"""Short-lived classroom session behind the project's existing Nginx."""
import getpass
import http.client
import ipaddress
import os
import re
import secrets
import select
import signal
import socketserver
import sys
import threading
import time
from http.cookies import CookieError, SimpleCookie
from pathlib import Path
from urllib.error import HTTPError

import assistant as app


DIRECTORY = Path(".logops/console")
SOCKET = DIRECTORY / "demo.sock"
ACTIVE = DIRECTORY / "active"
PAIR_PAGE = Path("web/pair.html")
SESSION_SECONDS = 45 * 60
PAIR_SECONDS = 180


class Pairing:
    """Only a code typed at the server console can activate a browser."""

    def __init__(self):
        self.lock = threading.Lock()
        self.pending = {}
        self.active = None
        self.until = 0

    def issue(self, client):
        now = time.monotonic()
        with self.lock:
            self.pending = {code: entry for code, entry in self.pending.items() if entry[1] > now}
            if self.active or len(self.pending) >= 64:
                return None
            code = f"{secrets.randbelow(1000000):06}"
            while code in self.pending:
                code = f"{secrets.randbelow(1000000):06}"
            token = secrets.token_urlsafe(32)
            self.pending[code] = ((client, token), now + PAIR_SECONDS)
            return code, token

    def approve(self, code):
        with self.lock:
            match = self.pending.pop(code, None)
            if not match or match[1] <= time.monotonic() or self.active:
                return False
            self.active = match[0]
            self.until = time.monotonic() + SESSION_SECONDS
            self.pending.clear()
            return True

    def status(self, client, token):
        now = time.monotonic()
        with self.lock:
            if self.active == (client, token) and now < self.until:
                return "ready"
            for identity, end in self.pending.values():
                if identity == (client, token) and now < end:
                    return "waiting"
            return "expired"


class ClassroomHandler(app.Handler):
    timeout = 12

    def session(self):
        return "/", app.DEMO_ROLE, app.DEMO_ROLE

    def status(self):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
        except CookieError:
            return "expired"
        entry = cookies.get("logops_demo")
        return self.server.pairing.status(self.headers.get("X-Real-IP"), entry.value if entry else "")

    def valid_host(self):
        return self.headers.get_all("Host") == [app.host] and bool(self.headers.get("X-Real-IP"))

    def do_HEAD(self):
        if not self.valid_host() or self.path != "/":
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def pairing_page(self):
        challenge = self.server.pairing.issue(self.headers["X-Real-IP"])
        if not challenge:
            return self.send("该演示已在其他窗口配对或等待人数过多，请回到原窗口或在终端重新启动。".encode(), "text/plain")
        code, self.new_cookie = challenge
        self.send(PAIR_PAGE.read_bytes().replace(b"@CODE@", code.encode()), "text/html")

    def end_headers(self):
        if hasattr(self, "new_cookie"):
            self.send_header("Set-Cookie", f"logops_demo={self.new_cookie}; Path=/demo/; "
                             f"Max-Age={SESSION_SECONDS+PAIR_SECONDS}; HttpOnly; SameSite=Strict")
        super().end_headers()

    def do_GET(self):
        if not self.valid_host():
            return self.send_error(404)
        status = self.status()
        if self.path == "/pair":
            return self.send({"status": status})
        if status != "ready":
            if self.path == "/":
                return self.pairing_page()
            return self.send_error(401)
        if self.path == "/":
            content = Path("out/index.html").read_bytes()
            flags = b'data-classroom="on" ' + (b'data-ai="on" ' if app.key else b"")
            return self.send(content.replace(b"<html ", b"<html " + flags, 1), "text/html")
        return super().do_GET()

    def do_POST(self):
        if not self.valid_host() or self.status() != "ready":
            return self.send_error(401)
        if self.path not in ("/task", "/automation", "/diagnose"):
            return self.send_error(403)
        return super().do_POST()


class ClassroomServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    # Finish an in-flight backup or restore before closing the process.
    daemon_threads = False

    def __init__(self):
        self.pairing = Pairing()
        super().__init__(str(SOCKET), ClassroomHandler)


def settings():
    values = {}
    for line in Path(".env").read_text().splitlines():
        name, _, value = line.partition("=")
        if name in {"WEB_BIND", "WEB_PORT", "PUBLIC_IP"}:
            values[name] = value.strip()
    address = values.get("PUBLIC_IP") if values.get("WEB_BIND") == "0.0.0.0" else "127.0.0.1"
    try:
        address = str(ipaddress.IPv4Address(address))
        port = int(values["WEB_PORT"])
        if not 1 <= port <= 65535:
            raise ValueError()
    except (KeyError, ValueError):
        sys.exit("请检查 .env 的 WEB_PORT 和 PUBLIC_IP。")
    return address, port


def connect_ai(mode=""):
    app.key = ""
    candidate = os.environ.pop("DEEPSEEK_API_KEY", "").strip()
    if mode == "--offline":
        print("本次为离线演示，AI 自动执行不可用。")
        return
    required = mode == "--ai"
    prompt = ("在线演示 · 请粘贴 DeepSeek API 密钥后按回车（隐藏输入） " if required
              else "DeepSeek 密钥（隐藏输入，直接回车使用离线编排） ")
    while True:
        if not candidate:
            candidate = getpass.getpass(prompt).strip()
        if not candidate:
            if required:
                print("未收到密钥，仍在等待。需要离线演示请按 Ctrl+C，再执行 ./demo.sh --offline。")
                continue
            print("已选择离线编排。")
            return
        if re.fullmatch(r"sk-[a-zA-Z0-9_-]{14,180}", candidate):
            try:
                reply = app.chat(candidate, [{"role": "user", "content": "Reply only OK"}])
                if reply.get("content"):
                    app.key = candidate
                    print("DeepSeek 已连接。")
                    return
                print("模型未返回内容，请重试。")
            except HTTPError as err:
                print("DeepSeek 连接失败，HTTP", err.code)
            except (OSError, ValueError, KeyError, IndexError, TypeError):
                print("连接 DeepSeek 失败，请检查服务器出网。")
        else:
            print("密钥格式有误，请重新输入。")
        candidate = ""


def check_nginx(port):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("HEAD", "/demo/", headers={"Host": app.host})
        if conn.getresponse().status != 200:
            sys.exit("Web 尚未载入课堂入口，请在当前目录重新执行 ./deploy.sh。")
    except OSError:
        sys.exit("未连上本机 Web，请先运行 ./check.sh。")
    finally:
        conn.close()


def wait_for_session(until):
    """Let the paired presenter connect from the terminal without restarting."""
    while not app.key:
        remaining = until - time.monotonic()
        if remaining <= 0:
            return
        print("可选：在此输入 ai 并回车，看到隐藏输入提示后再粘贴密钥。", flush=True)
        ready, _, _ = select.select([sys.stdin], [], [], remaining)
        if not ready:
            return
        line = sys.stdin.readline()
        if not line:
            return
        if line.strip().lower() == "ai":
            if not app.lock.acquire(False):
                print("请等本轮结束后再连接。")
                continue
            try:
                connect_ai()
            finally:
                app.lock.release()
    time.sleep(max(0, until - time.monotonic()))


def main():
    if not sys.stdin.isatty():
        sys.exit("请在 Linux 交互终端运行 ./demo.sh。")
    address, port = settings()
    app.host = f"{address}:{port}"
    with open(".logops/console.lock", "a") as lock:
        import fcntl
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit("课堂演示已在运行，请回到原终端。")
        ACTIVE.unlink(missing_ok=True)
        SOCKET.unlink(missing_ok=True)
        with ClassroomServer() as server:
            # The host parent directory is private. The container's non-root Nginx
            # sees just the read-only socket directory, never the Docker socket.
            SOCKET.chmod(0o666)
            server_thread = threading.Thread(target=server.serve_forever, daemon=True)
            server_thread.start()
            try:
                ACTIVE.touch()
                check_nginx(port)
                mode = sys.argv[1] if len(sys.argv) > 1 else ""
                connect_ai(mode)
                print(f"浏览器打开 http://{app.host}/")
                while not server.pairing.approve(input("请输入浏览器显示的六位配对码 ").strip()):
                    print("配对码无效或已过期，请刷新网页后重试。")
                app.classroom_until = server.pairing.until
                state = "DeepSeek 已连接" if app.key else "离线模式，AI 自动执行不可用"
                print(f"浏览器已配对 · {state} · 45 分钟。保持窗口打开，按 Ctrl+C 结束。", flush=True)
                threading.Thread(target=app.sampler, daemon=True, name="station-sampler").start()
                # Maintain the original expiry even while waiting for hidden input.
                signal.signal(signal.SIGALRM, stop)
                signal.alarm(SESSION_SECONDS)
                try:
                    wait_for_session(server.pairing.until)
                finally:
                    signal.alarm(0)
            finally:
                ACTIVE.unlink(missing_ok=True)
                server.shutdown()
                SOCKET.unlink(missing_ok=True)
                print("课堂入口已关闭，根地址返回静态报表。")


def stop(signum, frame):
    raise KeyboardInterrupt()


if __name__ == "__main__":

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, stop)
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        pass
