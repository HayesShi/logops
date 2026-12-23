"""Bounded task planning and Web recovery for the local operations console."""
import copy
import json
import re
import secrets
import threading
import time


READ_ONLY = re.compile(
    r"不要|禁止|暂不|别|无需|只读|不执行|不需要|不备份|不恢复|不部署|不重启|不巡检|不生成|不检查|取消|如何|怎么|能否|能不能|可不可以|为什么|什么是|是否|会不会|有没有|支持.*吗|吗[。！!]?\s*$|原理|[?？]"
)
KEY_PATTERN = re.compile(r"sk-[A-Za-z0-9_-]{10,}")
BACKUP_ID = re.compile(r"\d{4}-\d{2}-\d{2}\.[A-Za-z0-9]{8}")
RECOVERABLE = {"exited", "unhealthy"}

# Edges apply only when both actions were explicitly requested.
DEPENDENCIES = (
    ("report", "sync"), ("report", "rotate"), ("sync", "rotate"), ("sync", "backup"),
    ("check", "backup"),
    ("backup", "restore"), ("deploy", "check"), ("restart", "check"),
    ("repair", "check"),
)


def requested_actions(question, catalog, workers=None):
    if KEY_PATTERN.search(question) or READ_ONLY.search(question):
        return []
    matches = []
    for action, (_, _, pattern) in catalog.items():
        text = re.sub(r"(?:验证|还原|恢复数据库|恢复|检查)(?:已有|上次|最近一次)?备份", "", question) if action == "backup" else question
        found = re.search(pattern, text, re.I)
        if found:
            matches.append((found.start(), 0, action))
    for name, worker in (workers or {}).items():
        if name in question:
            position = question.index(name)
            for index, action in enumerate(worker.get("actions") or [worker.get("action")]):
                if action in catalog:
                    matches.append((position, index, action))
    return list(dict.fromkeys(action for _, _, action in sorted(matches)))


def order_actions(actions):
    remaining = list(dict.fromkeys(actions))
    ordered = []
    while remaining:
        for action in remaining:
            if not any(after == action and before in remaining for before, after in DEPENDENCIES):
                ordered.append(action)
                remaining.remove(action)
                break
        else:
            raise ValueError("任务依赖存在循环")
    return ordered


def build_plan(question, catalog, key="", chat=None, workers=None):
    """The model can propose an order for an already authorized set of actions."""
    requested = requested_actions(question, catalog, workers)
    if not requested:
        raise ValueError("请输入明确的运维操作，例如“检查服务，备份并恢复演练”。")
    source = "本机规划"
    ordered = order_actions(requested)
    if key and chat is not None and len(requested) > 1:
        try:
            request = {"question": question, "actions": {
                action: catalog[action][0] for action in requested
            }}
            response = chat(key, [
                {"role": "system", "content": (
                    "你只负责安排已授权的运维动作顺序。返回 JSON 对象 "
                    '{"actions":["action_id", "..."]}。'
                    "必须包含全部给定动作，且每个只出现一次。禁止添加动作、参数、命令或说明。"
                    "备份先于恢复，报表先于同步和归档，恢复服务后再巡检。"
                )},
                {"role": "user", "content": json.dumps(request, ensure_ascii=False)},
            ])
            raw = response.get("content", "")
            raw = re.sub(r"\A\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*\Z", "", raw, flags=re.I)
            proposed = json.loads(raw)["actions"]
            if (not isinstance(proposed, list)
                    or any(type(action) is not str for action in proposed)
                    or len(proposed) != len(requested)
                    or set(proposed) != set(requested)):
                raise ValueError("模型建议与授权动作不一致")
            ordered = order_actions(proposed)
            source = "DeepSeek + 本机依赖校验"
        except Exception:
            source = "本机规划（模型建议不可用）"
    return {"source": source, "actions": ordered}


def plan_steps(actions, catalog):
    return [
        {"action": action, "title": catalog[action][0], "status": "waiting", "detail": ""}
        for action in actions
    ]


def recovery_eligible(snapshot):
    services = snapshot.get("services", {})
    return (
        services.get("web") in RECOVERABLE
        and services.get("db") == "healthy"
        and type(snapshot.get("memory")) in (int, float)
        and type(snapshot.get("disk")) in (int, float)
        and 0 <= snapshot["memory"] <= 90
        and 0 <= snapshot["disk"] <= 80
    )


RECOVERY_STAGES = ("核对故障", "恢复 Web", "等待健康", "业务巡检")


def recover_web(run, probe, update, clock=time.monotonic, sleep=time.sleep, wait_seconds=55):
    """Run a single bounded recovery attempt, without touching the database."""
    update(0, "running", "重新读取容器和主机状态")
    current = probe()
    services = current.get("services", {})
    web = services.get("web")
    if web == "healthy":
        update(0, "ok", "Web 已自行恢复")
        return "skipped", "Web 已恢复，本次无需执行"
    if not recovery_eligible(current):
        update(0, "error", "Web 状态、数据库或主机资源不满足恢复条件")
        return "blocked", "需要人工检查"
    update(0, "ok", f"Web {web} · 数据库 healthy · 磁盘 {current['disk']}% · 内存 {current['memory']}%")
    command = (["docker", "compose", "start", "web"] if web == "exited" else
               ["docker", "compose", "restart", "--timeout", "10", "web"])
    update(1, "running", "启动停止的 Web" if web == "exited" else "重启不健康的 Web")
    result = run(command, 45)
    if result.returncode:
        update(1, "error", f"Docker 退出码 {result.returncode}")
        return "error", "恢复命令失败"
    update(1, "ok", "Docker 命令执行成功")
    update(2, "running", "等待容器健康检查")
    deadline = clock() + wait_seconds
    while True:
        services = probe().get("services", {})
        if services.get("db") != "healthy":
            update(2, "error", "数据库状态异常，转人工处理")
            return "error", "数据库状态异常"
        if services.get("web") == "healthy":
            update(2, "ok", "Web 与数据库均 healthy")
            break
        if clock() >= deadline:
            update(2, "error", "Web 未在等待时间内恢复健康")
            return "error", "健康检查超时"
        sleep(2)
    update(3, "running", "验证 HTTP、报告、数据库和主机")
    result = run(["./check.sh"], 75)
    if result.returncode:
        update(3, "error", f"巡检退出码 {result.returncode}，详见 out/alert.log")
        return "error", "容器启动成功，业务巡检失败"
    update(3, "ok", "check.sh exit 0 · 业务巡检通过")
    return "ok", "服务恢复且业务巡检通过"


class RecoverySupervisor:
    """An opt-in watcher, with a single attempt per continuous incident."""

    def __init__(self, task_lock, run_recovery, on_finish, cooldown=60,
                 clock=time.monotonic, submit=None):
        self.task_lock = task_lock
        self.run_recovery = run_recovery
        self.on_finish = on_finish
        self.cooldown = cooldown
        self.clock = clock
        self.submit = submit or self._submit_thread
        self.guard = threading.RLock()
        self.enabled = False
        self.last_sample = -1
        self.bad_samples = 0
        self.good_samples = 0
        self.attempted = False
        self.last_attempt = None
        self.current = None
        self.step_started = {}
        self.reason = "自动恢复已关闭"

    @staticmethod
    def _submit_thread(target):
        threading.Thread(target=target, name="web-recovery", daemon=True).start()

    def configure(self, enabled):
        if type(enabled) is not bool:
            raise ValueError("恢复开关必须是布尔值")
        with self.guard:
            if self.enabled != enabled:
                self.bad_samples = self.good_samples = 0
                if enabled and self.last_attempt is None:
                    self.attempted = False
                self.enabled = enabled
                self.reason = "等待采样" if enabled else "自动恢复已关闭"
            return self.view()

    def view(self):
        with self.guard:
            delay = 0 if self.last_attempt is None else max(
                0, int(self.cooldown - (self.clock() - self.last_attempt) + .999))
            return {
                "enabled": self.enabled, "reason": self.reason,
                "consecutive": self.bad_samples, "cooldown": delay, "cooldown_seconds": self.cooldown,
                "current": copy.deepcopy(self.current),
            }

    def consider(self, snapshot):
        with self.guard:
            stamp = snapshot.get("time")
            if not self.enabled or type(stamp) not in (int, float) or stamp <= self.last_sample:
                return False
            self.last_sample = stamp
            if self.current and self.current["status"] == "running":
                return False
            web = snapshot.get("services", {}).get("web")
            if web == "healthy":
                self.bad_samples = 0
                self.good_samples += 1
                if self.good_samples >= 2:
                    self.attempted = False
                self.reason = "Web 健康"
                return False
            self.good_samples = 0
            if not recovery_eligible(snapshot):
                self.bad_samples = 0
                self.reason = "当前故障不适合自动恢复，等待人工检查"
                return False
            self.bad_samples = min(self.bad_samples + 1, 2)
            if self.attempted:
                self.reason = "本次故障已尝试恢复，等待人工检查或健康状态"
                return False
            if self.bad_samples < 2:
                self.reason = "等待第二次异常采样"
                return False
            if self.last_attempt is not None and self.clock() - self.last_attempt < self.cooldown:
                self.reason = "恢复冷却中"
                return False
            if not self.task_lock.acquire(False):
                self.reason = "已有运维任务，稍后重新检查"
                return False
            self.last_attempt = self.clock()
            self.attempted = True
            self.step_started.clear()
            self.current = {
                "id": secrets.token_hex(8), "started": int(time.time()), "ended": None,
                "observed": web, "status": "running", "detail": "",
                "steps": [{"title": name, "status": "waiting", "detail": ""} for name in RECOVERY_STAGES],
            }
            self.reason = "正在执行恢复"
        try:
            self.submit(self._perform)
        except Exception:
            self._complete("error", "无法启动恢复工作线程")
        return True

    def _update(self, index, status, detail):
        with self.guard:
            step = self.current["steps"][index]
            step.update(status=status, detail=detail)
            if status == "running":
                step["started"] = int(time.time())
                self.step_started[index] = self.clock()
            elif status in ("ok", "error"):
                step["ended"] = int(time.time())
                if index in self.step_started:
                    step["elapsed"] = round(self.clock() - self.step_started.pop(index), 2)

    def _perform(self):
        try:
            status, detail = self.run_recovery(self._update)
        except Exception as exc:
            status, detail = "error", "恢复过程异常（" + type(exc).__name__ + "）"
        self._complete(status, detail)

    def _complete(self, status, detail):
        with self.guard:
            self.current.update(status=status, detail=detail, ended=int(time.time()))
            for step in self.current["steps"]:
                if step["status"] == "running":
                    step.update(status="error", detail=detail)
                elif step["status"] == "waiting":
                    step.update(status="skipped", detail="前置条件未满足")
            self.step_started.clear()
            self.reason = detail
            record = copy.deepcopy(self.current)
        try:
            self.on_finish(record)
        finally:
            self.task_lock.release()
