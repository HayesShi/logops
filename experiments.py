"""Bounded classroom experiments. Only lab.sh can generate observations."""
import copy
import json
import os
import subprocess
import threading
import time


OPTIONS = {"shell": ("10000", "50000", "100000"), "docker": ("short", "long")}


class Experiments:
    def __init__(self, root, operations_lock):
        self.root = root
        self.operations_lock = operations_lock
        self.guard = threading.Lock()
        self.current = None
        self.owner = None

    def handle(self, payload, owner):
        action = payload["action"]
        if action == "lab-status":
            with self.guard:
                return {"lab": copy.deepcopy(self.current) if owner == self.owner else None}
        name, option = payload.get("name"), payload.get("option")
        if (action != "lab-run" or set(payload) != {"action", "name", "option"} or
                not isinstance(name, str) or option not in OPTIONS.get(name, ())):
            raise ValueError("请选择实验和对应的参数。")
        if not self.operations_lock.acquire(False):
            return {"error": "有任务正在运行，请等它完成再试。"}
        job = dict(name=name, option=option, started=int(time.time()), status="running", events=[])
        with self.guard:
            self.owner, self.current = owner, job
            try:
                threading.Thread(target=self._measure, args=(job,), daemon=True).start()
            except RuntimeError:
                self.current = None
                self.operations_lock.release()
                return {"error": "实验未能启动。"}
            return {"lab": copy.deepcopy(job)}

    def _measure(self, job):
        failed = True
        try:
            cmd = ["timeout", "-k", "5s", "60s", "./lab.sh", job["name"], job["option"], "--json"]
            with subprocess.Popen(cmd, cwd=self.root, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
                                  env={k:v for k,v in os.environ.items() if k != "DEEPSEEK_API_KEY"}) as proc:
                for line in proc.stdout:
                    event = json.loads(line)
                    if not isinstance(event, dict) or "event" not in event:
                        break
                    with self.guard:
                        job["events"].append(event)
                rc = proc.wait()
            final = "summary" if job["name"] == "shell" else "cleaned"
            failed = rc != 0 or not job["events"] or job["events"][-1]["event"] != final
        except (OSError, ValueError):
            pass
        finally:
            with self.guard:
                if failed:
                    job["message"] = ("请检查访问日志和可用空间，再从终端执行 ./lab.sh shell。" if job["name"] == "shell"
                                      else "未完成容器实测。请检查 Docker 和 Web 状态，或在终端执行 ./lab.sh docker。")
                job["status"] = "error" if failed else "done"
                self.operations_lock.release()
