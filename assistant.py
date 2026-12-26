import argparse, csv, getpass, json, os, re, secrets, shutil, subprocess, sys
import time, threading, copy
from automation import (BACKUP_ID, EFFECTS, KEY_PATTERN, RecoverySupervisor, build_plan,
                        recover_web, requested_actions, order_actions)
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.parse import urlsplit, parse_qs
from workflows import linear_graph, validate_graph, graph_steps, valid_name, skip_reason
from database import read_overview, read_rows, backup_inventory
from experiments import Experiments
import goal_agent
import worker_catalog as wc

ROOT = Path.cwd()
FILES = {"": "index.html", "summary.csv": "summary.csv", "report.md": "report.md"}
TASKS = {
    "check": ("巡检", ["./check.sh"], r"检查|巡检|健康|诊断|检测|check"),
    "report": ("生成报告", ["./analyze.sh","--log","data/logs/access.log","--top","10","--out","out"], r"重新生成|生成(?:运维|日志|统计)?报告|生成报表|更新报|刷新报|report"),
    "backup": ("全库备份", ["./ops.sh","backup"], r"备份(?!清单|记录|列表)|backup"),
    "restore": ("临时库恢复演练", ["./ops.sh","restore"], r"恢复演练|还原演练|验证备份|还原备份|恢复数据库备份|restore"),
    "sync": ("同步入库", ["./ops.sh","sync"], r"同步|入库|sync"),
    "rotate": ("七天归档", ["./ops.sh","rotate"], r"(?<!比较)归档|轮转|rotate"),
    "deploy": ("部署", ["./deploy.sh"], r"部署|deploy"),
    "compare": ("镜像对比", ["./ops.sh","compare"], r"对比镜像|镜像对比|比较镜像|compare"),
    "restart": ("重启网页", ["docker","compose","restart","web"], r"重启网页|重启服务|重启web"),
    "repair": ("恢复 Web 并复查", ["docker","compose","up","-d","--no-build","--pull","never","--wait","web"],r"修复|恢复服务|恢复网页|恢复web|拉起|启动服务"),
}
TASKS.update({k: (row[0], [], row[3]) for k, row in wc.READERS.items()})
TASKS["acceptance"] = ("发布验收", [], r"发布验收|上线验收")
lock=threading.Lock()
experiments=Experiments(ROOT, lock)
DEMO_ROLE = "演示员"
DEMO_TASKS = {k: TASKS[k] for k in ("check", "report", "backup", "restore", "acceptance", *wc.READERS)}
demo_library = {"workers": {}, "flows": {}}
sample_lock=threading.Lock()
live={}
last_cpu=None
key=""
steps=[]
active_workflow = None
active_goal = None
scheduled_job = None
classroom_until = None
pending_plans = {}

def run(cmd,timeout=12,input_text=None):
    input_arg = {"stdin": subprocess.DEVNULL} if input_text is None else {"input": input_text}
    return subprocess.run(cmd,cwd=ROOT,capture_output=True,text=True,errors="replace",
        timeout=timeout, **input_arg,
        env={k:v for k,v in os.environ.items() if k!="DEEPSEEK_API_KEY"})

def summary(file=None):
    stats={"hourly_5xx":[0]*24}
    with (file or ROOT/"out/summary.csv").open(encoding="utf8",newline="") as f:
        for row in csv.DictReader(f):
            name=row["metric"]
            if name in ("total_requests","unique_ips","invalid_lines"):
                stats[name]=int(row["count"])
            elif name in ("status_code","hourly_requests"):
                stats.setdefault(name,{})[row["key"]]=int(row["count"])
            elif name=="error_5xx":
                stats["hourly_5xx"][int(row["key"][12:14])]+=1
    return stats

def history():
    result=[]
    for file in sorted((ROOT/".logops/history").glob("????-??-??/report/summary.csv"))[-7:]:
        try:
            data=summary(file)
            result.append([file.parent.parent.name,data["total_requests"],sum(data["hourly_5xx"])])
        except (KeyError,ValueError,OSError,IndexError):
            continue
    return result

def monitor():
    global last_cpu,live
    with sample_lock:
        if live.get("time") and threading.current_thread().name!="station-sampler":
            return live
        if live.get("time") and time.time()-live["time"]<2:return live
        mem={line.split()[0]:int(line.split()[1]) for line in Path("/proc/meminfo").read_text().splitlines()}
        ticks=list(map(int,Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
        now=(sum(ticks),sum(ticks[3:5]))
        cpu=None
        if last_cpu and now[0]>last_cpu[0]:
            cpu=round(100*(1-(now[1]-last_cpu[1])/(now[0]-last_cpu[0])),1)
        last_cpu=now
        usage=shutil.disk_usage(ROOT)
        data={"until":int(time.time()),"cpu":cpu,"memory":round(100*(1-mem["MemAvailable:"]/mem["MemTotal:"]),1),
              "disk":round(100*usage.used/usage.total,1),"services":{"web":"missing","db":"missing"},"logs":[]}
        rows=[]
        try:
            ps=run(["docker","compose","ps","-a","--format","json"])
            if ps.returncode: raise ValueError()
            raw=ps.stdout.strip()
            entries=json.loads(raw) if raw.startswith("[") else [json.loads(j) for j in raw.splitlines()]
            for c in entries:
                service=c["Service"]
                if service not in data["services"]:continue
                data["services"][service]=(c.get("Health") or "running") if c["State"]=="running" else c["State"]
                if service=="web":
                    lines=run(["docker","logs","--timestamps","--since",str(live.get("until",int(time.time())-5)),"--until",str(int(data["until"])),"--tail","10000",c["ID"]])
                    for line in lines.stdout.splitlines():
                        found=re.search(r'"(GET|POST|HEAD|OPTIONS|PUT|DELETE|PATCH) ([^ ?]+)[^"]*" (\d{3}) ',line)
                        if found:
                            rows.append([line[11:19],found[1],found[2][:96],found[3]])
        except (OSError,ValueError,KeyError,subprocess.TimeoutExpired):
            data["services"]={"web":"unknown","db":"unknown"}
        data["time"]=int(time.time())
        observe(data,rows)
        data["logs"]=recent[-16:]
        live=data
        return data

def record(title, status, detail=""):
    with guard:
        steps.append({"title": title, "status": status, "detail": detail[:350]})
        return len(steps) - 1


def step_update(index, status, detail="", **extra):
    with guard:
        steps[index].update(status=status, detail=detail[:350], **extra)
        if active_workflow and active_workflow["status"] == "running":
            active_workflow["steps"] = copy.deepcopy(steps)
            save()


def execute(action, position=None, backup_id=None):
    global live
    title, raw_command, _ = TASKS[action]
    command = list(raw_command)
    if action == "restore" and backup_id is not None:
        if not BACKUP_ID.fullmatch(backup_id):
            raise ValueError("备份标识无效")
        command.append(backup_id)
    index = record(title, "waiting") if position is None else position
    started = time.monotonic()
    step_update(index, "running", started=int(time.time()))
    ok = False
    detail = ""
    extra = {}
    if action in wc.READERS or action == "acceptance":
        try:
            args = wc.arguments(action, steps[index].get("args", {}))
            if action == "acceptance":
                results = {name: goal_agent.probe(ROOT, page)["http"] for page, name in wc.PAGES.items()}
                ok = all(code == 200 for code in results.values())
                detail = "四项验收通过" if ok else "验收未通过，后续步骤已停止"
                data = {"验收": detail, **{k: v or "无响应" for k, v in results.items()}}
            else:
                if action == "query":
                    args = {"group": ["path"], "sort": "5xx", "top": 5, **args}
                data = goal_agent.observe(sys.modules[__name__], action, args)
                ok, detail = True, "已采集，详见回执"
            extra = {"evidence": data, "args": args}
        except (OSError, subprocess.TimeoutExpired, ValueError, KeyError, StopIteration, IndexError):
            detail = "未取得有效数据，请检查服务、文件及采样权限"
        step_update(index, "ok" if ok else "error", detail, ended=int(time.time()),
                    elapsed=round(time.monotonic()-started, 2), **extra)
        audit(title, "成功" if ok else "失败")
        return ok
    try:
        proc = run(command, 210)
        ok = proc.returncode == 0
        if ok and action in ("restart", "repair"):
            ready = run(["docker", "compose", "up", "-d", "--no-build", "--pull", "never",
                         "--wait", "--wait-timeout", "55", "web"], 70)
            ok = ready.returncode == 0 and run(["./check.sh"], 75).returncode == 0
            if ok:
                detail = "Web 健康检查和系统巡检通过"
        elif ok and action == "backup":
            # Pass the exact artifact to the following restore action, rather than reading latest.
            found = re.search(r"全库备份\s+\.logops/backups/([^/\s]+)/full\.dump",
                              proc.stdout)
            if found and BACKUP_ID.fullmatch(found[1]):
                extra["backup_id"] = found[1]
                detail = "备份 " + found[1]
            else:
                ok = False
                detail = "备份未返回有效的归档标识"
        elif ok and action in ("check", "restore", "rotate", "compare", "deploy", "report"):
            detail = proc.stdout.strip().splitlines()[-1][:300] if proc.stdout.strip() else "退出码 0"
        elif ok:
            detail = "退出码 0"
        if not ok and not detail:
            detail = "退出码 " + str(proc.returncode) + " · 检查 out/alert.log 或 docker compose ps"
    except (OSError, subprocess.TimeoutExpired):
        detail = "超时或缺少依赖，请检查服务状态"
    with sample_lock:
        live.pop("time", None)
    step_update(index, "ok" if ok else "error", detail, ended=int(time.time()),
                elapsed=round(time.monotonic() - started, 2), **extra)
    audit(title, "成功" if ok else "失败")
    return ok


def workflow_result(plan):
    """Run a validated plan under the shared operations lock."""
    global active_workflow
    if "graph" not in plan:
        plan = {**plan, **validate_graph(linear_graph(plan["actions"], TASKS), TASKS)}
    actions = plan["actions"]
    with guard:
        steps[:] = graph_steps(plan, TASKS)
        active_workflow = {
            "id": secrets.token_hex(8), "source": plan["source"],
            "started": int(time.time()), "ended": None, "status": "running",
            "steps": copy.deepcopy(steps), "graph": copy.deepcopy(plan["graph"]),
        }
        state.setdefault("workflows", []).insert(0, active_workflow)
        del state["workflows"][20:]
        save()
    backup_id = None
    executed = {s['node_id']: s for s in steps}
    failed = False
    try:
        for index, action in enumerate(actions):
            if failed:
                step_update(index, "skipped", "前置任务失败，停止后续操作")
                continue
            try:
                reason = skip_reason(plan["graph"]["edges"], executed, steps[index]["node_id"])
                if reason:
                    step_update(index, "skipped", reason)
                    continue
                if action == "restore" and "backup" in actions and backup_id is None:
                    step_update(index, "error", "本次备份没有可验证的归档标识")
                    failed = True
                else:
                    ok = execute(action, position=index,
                                 backup_id=backup_id if action == "restore" else None)
                    failed = not ok
                    if action == "backup" and ok:
                        backup_id = steps[index].get("backup_id")
            except Exception as exc:
                step_update(index, "error", "任务异常（" + type(exc).__name__ + "）")
                failed = True
    finally:
        with guard:
            for step in steps:
                if step["status"] in ("waiting", "running"):
                    step.update(status="skipped", detail="任务中断")
                    failed = True
            active_workflow.update(
                status="error" if failed else "ok", ended=int(time.time()),
                steps=copy.deepcopy(steps))
            save()
            result = copy.deepcopy(active_workflow)
        audit("任务编排", "失败" if failed else "成功")
    completed = sum(step["status"] == "ok" for step in result["steps"])
    skipped = sum(step["status"] == "skipped" for step in result["steps"])
    return {
        "message": ("已完成" if not failed else "任务已停止") +
                   f" · {completed}/{len(actions)} 步成功" + (f"，跳过 {skipped} 步" if skipped else ""),
        "refresh": any(step["status"] == "ok" and step["action"] in ("report", "deploy")
                       for step in result["steps"]),
        "source": plan["source"], "workflow": result, "steps": result["steps"],
    }


def chat(secret,messages,tools=None):
    body={"model":"deepseek-flash","thinking":{"type":"disabled"},"max_tokens":600,"messages":messages}
    if tools:body["tools"]=tools
    req=Request("https://api.deepseek.com/chat/completions",json.dumps(body).encode(),
        {"Authorization":"Bearer "+secret,"Content-Type":"application/json"})
    with urlopen(req,timeout=35) as r:
        return json.load(r)["choices"][0]["message"]

def ask(q, *, read_only=False):
    if KEY_PATTERN.search(q):
        return {"message": "请用密钥设置连接，不要在聊天框粘贴密钥。"}
    workers = state.get("workers", {})
    explicit = [] if read_only else requested_actions(q, TASKS, workers)
    if explicit:
        return workflow_result({"actions": order_actions(explicit), "source": "助手快捷操作"})

    data = summary()
    if not key:
        error = bool(re.search("5xx|错误|故障", q, re.I))
        series = data["hourly_5xx"] if error else list(data["hourly_requests"].values())
        return {"message": f"本机统计 · {'5xx' if error else '请求'}共 {sum(series):,} 次。峰值在 {series.index(max(series)):02}:00，共 {max(series):,} 次。"}

    snapshot = monitor()
    info = {k: v for k, v in snapshot.items() if k != "logs"}
    info["report"] = data
    info["history"] = history()
    messages = [
        {"role": "system", "content": "你是 Logops 的中文运维助手。根据汇总做只读分析，区分离线报告和实时指标。不要虚构原因、索要密钥或声称执行过操作。"},
        {"role": "user", "content": json.dumps({"question": q, "data": info}, ensure_ascii=False)},
    ]
    msg = chat(key, messages)
    return {"message": msg.get("content") or "未返回文字。"}


# Local-only incident station. Grants expire on restart and never enter the audit log.
state_path=ROOT/".logops/station.json"
guard=threading.RLock()
actor=threading.local()
grants={}
samples=[]
recent=[]
limits={"5xx":10,"请求":100,"CPU":90,"内存":90,"磁盘":80}
state={"limits":limits.copy(),"alerts":[],"audit":[]}
if state_path.exists():state=json.loads(state_path.read_text(encoding="utf8"))
state.setdefault("workflows", [])
state.setdefault("recoveries", [])
state.setdefault("flows", {})
state.setdefault("workers", {})

# An interrupted job is visible after restart. A new process never resumes it.
for previous in state["workflows"]:
    if previous.get("status") == "running":
        previous.update(status="interrupted", ended=int(time.time()))
        for step in previous["steps"]:
            if step["status"] in ("waiting", "running"):
                step.update(status="skipped", detail="运维台重启，需核对现状")

def save():
    state_path.parent.mkdir(exist_ok=True,mode=0o700)
    tmp=state_path.with_suffix(".tmp-"+secrets.token_hex(6))
    with tmp.open("x",encoding="utf8") as f:
        os.chmod(tmp,0o600)
        json.dump(state,f,ensure_ascii=False)
    tmp.replace(state_path)

def audit(action,result="完成",who=None):
    with guard:
        state["audit"].insert(0,[int(time.time()),who or getattr(actor,"name","系统"),action,result])
        del state["audit"][500:]
        save()

def observe(data,rows):
    with guard:
        t=data["time"]
        n=len(rows)
        e=sum(r[-1].startswith("5") for r in rows)
        recent.extend(rows)
        del recent[:-200]
        samples.append([t,n,e,data["cpu"],data["memory"],data["disk"],sum(r[-1].startswith("4") for r in rows)])
        del samples[:-720]
        checks={"5xx":100*e/n if n else None,"请求":n,"CPU":data["cpu"],"内存":data["memory"],"磁盘":data["disk"]}
        for k,v in data["services"].items():checks[k]=v
        for k,v in checks.items():
            if v is None:continue
            threshold=state["limits"].get(k)
            bad=v not in ("running","healthy") if threshold is None else v>=threshold
            item=next((a for a in state["alerts"] if a["k"]==k and not a.get("end")),None)
            if bad and not item:
                desc=str(v) if threshold is None else f"{v:.1f} ≥ {threshold}"+(" 次" if k=="请求" else "%")
                state["alerts"].insert(0,dict(id=secrets.token_hex(8),k=k,start=t,desc=desc,status="待确认"))
                if len(state["alerts"])>200:
                    for j in range(len(state["alerts"])-1,-1,-1):
                        if state["alerts"][j].get("end"):
                            state["alerts"].pop(j)
                            break
                audit(k+" 告警",desc,"采样器")
            elif not bad and item:
                item.update(end=t,status="已恢复")
                audit(k+" 恢复","正常","采样器")

def recovery_probe():
    """Read fresh state independently of the browser's cached sampler."""
    data = {"services": {"web": "unknown", "db": "unknown"}, "memory": None, "disk": None}
    ps = run(["docker", "compose", "ps", "-a", "--format", "json"])
    if ps.returncode:
        return data
    raw = ps.stdout.strip()
    try:
        entries = json.loads(raw) if raw.startswith("[") else [json.loads(j) for j in raw.splitlines()]
        for service in data["services"]:
            matches = [item for item in entries if item.get("Service") == service]
            if len(matches) == 1:
                item = matches[0]
                data["services"][service] = (item.get("Health") or "running") if item["State"] == "running" else item["State"]
        mem = {line.split()[0]: int(line.split()[1]) for line in Path("/proc/meminfo").read_text().splitlines()}
        data["memory"] = round(100 * (1 - mem["MemAvailable:"] / mem["MemTotal:"]), 1)
        disk = shutil.disk_usage(ROOT)
        data["disk"] = round(100 * disk.used / disk.total, 1)
    except (OSError, ValueError, TypeError, KeyError, IndexError):
        data["services"] = {"web": "unknown", "db": "unknown"}
    return data


def recovery_finished(result):
    with guard:
        state.setdefault("recoveries", []).insert(0, result)
        del state["recoveries"][20:]
        save()
    with sample_lock:
        live.pop("time", None)
    audit("Web 自动恢复", result["detail"], "恢复执行器")


recovery = RecoverySupervisor(
    lock, lambda update: recover_web(run, recovery_probe, update), recovery_finished
)


def automation_view(role):
    live_recovery = recovery.view()
    observed = live
    runtime = {
        "web": observed.get("services", {}).get("web", "unknown"),
        "db": observed.get("services", {}).get("db", "unknown"),
        "sampled": observed.get("time", observed.get("until")),
    }
    catalog = DEMO_TASKS if role == DEMO_ROLE else TASKS
    library = demo_library if role == DEMO_ROLE else state
    with guard:
        workflows = state.get("workflows", [])
        if role == DEMO_ROLE:
            workflows = [w for w in workflows if (w.get("role") == DEMO_ROLE if w.get("adaptive")
                         else all(s.get("action") in catalog for s in w["steps"]))]
        return {
            "role": role, "ai": bool(key) and role in ("管理员", DEMO_ROLE),
            "scheduler": True, "auto_review": True, "agent_rules": True, "repeat_supported": True, "bounded_repeat": True, "branching": True, "server_time": time.time(),
            "schedule": (copy.deepcopy(scheduled_job["view"]) if scheduled_job
                         and scheduled_job["role"] == role else None),
            "runtime": runtime,
            "catalog": [wc.metadata(action, values[0], EFFECTS[action]) for action, values in catalog.items()] if role != "访客" else [],
            "workers": copy.deepcopy(library.get("workers", {})) if role != "访客" else {},
            "flows": copy.deepcopy(library.get("flows", {})) if role != "访客" else {},
            "recovery": live_recovery if role != "访客" else {
                "enabled": live_recovery["enabled"], "reason": live_recovery["reason"]},
            "recoveries": copy.deepcopy(state.get("recoveries", [])) if role != "访客" else [],
            "workflows": copy.deepcopy(workflows) if role != "访客" else [],
        }


def preview_request(payload, user, catalog, library):
    question = payload.get("q")
    if not isinstance(question, str) or not 0 < len(question.strip()) <= 360:
        raise ValueError("请输入任务内容")
    parent = payload.get("previous")
    with guard:
        previous = None
        if parent is not None:
            entry = pending_plans.get(parent) if isinstance(parent, str) else None
            if not entry or entry["owner"] != user or entry["expires"] <= time.monotonic():
                raise ValueError("原计划已过期，请点新任务重新描述需求。")
            previous = entry["plan"]
            if previous.get("source") == "可视化编排":
                raise ValueError("请在画布里编辑工作流，以保留连线和参数。")
        workers = copy.deepcopy(library.get("workers", {}))
    # A slow model response must not block recovery, inspection or an ongoing job.
    plan = build_plan(question, catalog, key, chat, workers, previous, live.get("services"))
    if plan.get("clarify"):
        return plan
    plan.update(validate_graph(linear_graph(plan["actions"], catalog), catalog))
    return keep_preview(plan, user, parent)


def keep_preview(plan, user, parent=None):
    with guard:
        now = time.monotonic()
        for token in list(pending_plans):
            if pending_plans[token]["expires"] <= now:
                del pending_plans[token]
        if parent is not None and pending_plans.pop(parent, None) is None:
            raise ValueError("原计划已失效，请重新生成。")
        token = secrets.token_urlsafe(24)
        if len(pending_plans) >= 20:
            del pending_plans[next(iter(pending_plans))]
        pending_plans[token] = {"owner": user, "expires": now + 300, "plan": plan}
    steps = graph_steps(plan, TASKS)
    for step in steps:
        step["effect"] = wc.describe(step["action"], step.get("args", {}), EFFECTS[step["action"]])
    if "restore" in plan["actions"]:
        origin = "本次新备份" if "backup" in plan["actions"] else "最近一次已有备份"
        steps[plan["actions"].index("restore")]["effect"] = "使用" + origin + "，" + EFFECTS["restore"]
    return {"ok": True, "token": token, "source": plan["source"], "goal": plan.get("goal", ""),
            "steps": steps, "graph": plan["graph"]}


def arm_schedule(job, delay):
    timer = threading.Timer(delay, fire_schedule, args=(job,))
    timer.daemon = True
    job["timer"] = timer
    timer.start()


def fire_schedule(job):
    with guard:
        if scheduled_job is not job or job["view"]["status"] != "pending":
            return
        job["view"]["status"] = "starting"
        job["view"]["attempts"] = job["view"].get("attempts", 0) + 1
    actor.name = job["user"]
    try:
        if job["role"] == DEMO_ROLE and classroom_until and time.monotonic() >= classroom_until:
            raise ValueError("配对已过期，请重新预约")
        if "plan" in job:
            if not lock.acquire(False):
                raise ValueError("到点时有其他任务运行，本次未启动")
            try:
                plan = dict(job["plan"], source="定时启动 · " + job["plan"]["source"])
                result = workflow_result(plan)
            finally:
                lock.release()
        else:
            result = goal_agent.start(sys.modules[__name__], job["request"], job["role"],
                                      job["user"], scheduled_at=job["view"]["due"])
        if result.get("error"):
            raise ValueError(result["error"])
        with guard:
            view = job["view"]
            view.update(status="started", run=result.get("id") or result["workflow"]["id"])
            view["runs"] += 1
            view.pop("error", None)
    except Exception as exc:
        with guard:
            job["view"].update(status="error", error=str(exc) if isinstance(exc, ValueError)
                               else "定时任务启动异常，请核对执行历史")
    finally:
        with guard:
            if scheduled_job is job and job["view"].get("interval"):
                schedule_next(job)


def schedule_next(job):
    """Keep the original cadence. Missed runs never accumulate or overlap."""
    view = job["view"]
    now = time.monotonic()
    interval = view["interval"]
    if view.get("limit") and view["attempts"] >= view["limit"]:
        view.update(status="finished", reason=f"已结束 {view['attempts']} 轮，启动 {view['runs']} 次。")
        return
    missed = max(0, int((now - job["deadline"]) // interval))
    job["deadline"] += (missed + 1) * interval
    if job["role"] == DEMO_ROLE and classroom_until and job["deadline"] >= classroom_until:
        view.update(status="finished", reason="配对结束前已无下一轮")
        return
    delay = job["deadline"] - now
    view.update(status="pending", due=time.time() + delay)
    arm_schedule(job, delay)


def schedule_action(payload, role, user, catalog):
    global scheduled_job
    with guard:
        current = scheduled_job
        if payload["action"] == "cancel-schedule":
            if not current or current["role"] != role or current["user"] != user or (
                    current["view"]["id"] != payload.get("id") or
                    current["view"]["status"] not in ("pending", "starting")):
                return {"error": "该预约已结束或已开始执行"}
            if current["view"]["status"] == "starting" and not current["view"].get("interval"):
                return {"error": "任务已启动，请查看执行进度"}
            current["timer"].cancel()
            scheduled_job = None
            return {"ok": True}
        if current and current["view"]["status"] in ("pending", "starting"):
            return {"error": "已有待执行的预约，请先取消或等待它启动"}
        delay = payload.get("delay")
        interval = payload.get("interval", 0)
        limit = payload.get("limit", 0)
        if type(limit) is not int or not 0 <= limit <= 100 or (limit and not interval):
            raise ValueError("重复次数请设置为 1 到 100 轮，或不设上限")
        minimum = 5 if 1 <= limit <= 10 else 10
        if type(interval) is not int or interval != 0 and not minimum <= interval <= 86400:
            raise ValueError(f"当前重复间隔可设置为 {minimum} 秒到 24 小时")
        if type(delay) is not int or not (0 if interval else 1) <= delay <= 86400:
            raise ValueError("请设置一天内的启动时间")
        if role == DEMO_ROLE and classroom_until and time.monotonic()+delay >= classroom_until:
            raise ValueError("启动时间超出本次配对时限，请缩短倒计时")
        job = {"user": user, "role": role}
        token = payload.get("token")
        if payload.get("health") is True and not key and token is None:
            job["plan"] = {"actions":["check"], "source":"全身体检"}
            title = "全身体检"
        elif token is not None:
            entry = pending_plans.get(token) if isinstance(token, str) else None
            if not entry or entry["owner"] != user or entry["expires"] <= time.monotonic():
                raise ValueError("计划已失效，请重新生成")
            plan = entry["plan"]
            if any(action not in catalog for action in plan["actions"]):
                raise ValueError("此会话无权执行该计划")
            job["plan"] = copy.deepcopy(plan)
            title = " → ".join(catalog[a][0] for a in plan["actions"])
        else:
            goal_agent.validate_request(sys.modules[__name__], payload)
            job["request"] = {k: payload.get(k) for k in ("q", "allow", "follow")}
            job["request"]["allow"] = payload.get("allow", [])
            title = payload["q"]
        job["deadline"] = time.monotonic()+delay
        job["view"] = {"id": secrets.token_hex(8), "due": time.time()+delay, "interval": interval,
                       "title": title, "status": "pending", "runs": 0, "attempts": 0, "limit": limit}
        arm_schedule(job, delay)
        scheduled_job = job
        if token:
            del pending_plans[token]
        return {"ok": True, "schedule": copy.deepcopy(job["view"]), "server_time": time.time()}


def index_experiment(payload):
    """Compare plans on a private, bounded copy of the log, never public.metrics."""
    code, hour = payload.get("code"), payload.get("hour")
    if (set(payload) != {"action", "code", "hour"} or type(code) is not int or
            not 100 <= code <= 599 or
            hour is not None and (type(hour) is not int or not 0 <= hour <= 23)):
        raise ValueError("请指定 100 到 599 的状态码，以及时段或全天。")
    if not lock.acquire(False):
        return {"error": "另一个任务正在运行，请稍后再测。"}
    try:
        result = run(["./index.sh", str(code), "all" if hour is None else str(hour), "--json"], 30)
        if result.returncode:
            return {"error": "实验未完成，请检查数据库、日志格式和文件大小（上限 128 MiB）。"}
        data = json.loads(result.stdout)
        if data.get("same_rows") is not True:
            return {"error": "两组返回结果未通过核对，请检查日志。"}
        return data
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError):
        return {"error": "未取得完整的执行计划，请检查数据库后重试。"}
    finally:
        lock.release()


def automation_action(payload, role, user):
    if role not in ("管理员", DEMO_ROLE):
        audit("拒绝自动化操作", "权限不足")
        return {"error": "权限不足"}
    action = payload.get("action")
    if action in ("lab-run", "lab-status"):
        return experiments.handle(payload, (role, user))
    if action == "index-test":
        return index_experiment(payload)
    if action == "auto" and not key:
        goal = payload.get("q")
        if not isinstance(goal, str) or not 0 < len(goal.strip()) <= 360 or KEY_PATTERN.search(goal):
            raise ValueError("请输入 1 到 360 字的目标，不要输入密钥。")
        if payload.get("allow") or not goal_agent.review_scope(goal):
            return {"preview": True}
    if action in ("goal", "auto"):
        return goal_agent.start(sys.modules[__name__], payload, role, user)
    if action == "stop-goal":
        with guard:
            current = active_goal
            if current and current.job["id"] == payload.get("id") and current.job["role"] == role:
                current.stop.set()
                return {"ok": True}
        return {"error": "任务已结束或不属于当前演示"}
    catalog = DEMO_TASKS if role == DEMO_ROLE else TASKS
    library = demo_library if role == DEMO_ROLE else state
    if action in ("schedule", "cancel-schedule"):
        return schedule_action(payload, role, user, catalog)
    if action == "recovery":
        if role != "管理员":
            return {"error": "自动恢复仅限本机管理员。"}
        updated = recovery.configure(payload.get("enabled"))
        audit("Web 自动恢复", "已开启" if updated["enabled"] else "已关闭")
        return {"ok": True, "recovery": updated}
    if action == "save-worker":
        name = valid_name(payload.get("name"))
        actions = payload.get("actions", [payload.get("worker_action")])
        if (not isinstance(actions, list) or not 1 <= len(actions) <= len(catalog)
                or any(not isinstance(action, str) or action not in catalog for action in actions)
                or len(set(actions)) != len(actions)):
            raise ValueError("请选择有效的 Worker 动作")
        actions = order_actions(actions)
        with guard:
            workers = library.setdefault("workers", {})
            if len(workers) >= 30 and name not in workers:
                raise ValueError("Worker 数量达到上限")
            workers[name] = {"actions": actions, "label": name}
            if len(actions) == 1:
                workers[name]["action"] = actions[0]
            if library is state:
                save()
        audit("保存自定义 Worker", name)
        return {"ok": True, "workers": copy.deepcopy(workers)}
    if action == "save-flow":
        name = valid_name(payload.get("name"))
        graph = validate_graph(payload.get("graph"), catalog)["graph"]
        with guard:
            flows = library.setdefault("flows", {})
            if len(flows) >= 30 and name not in flows:
                raise ValueError("工作流模板数量达到上限")
            flows[name] = graph
            if library is state:
                save()
        audit("保存工作流", name)
        return {"ok": True, "graph": graph, "flows": copy.deepcopy(flows)}
    if action == "preview":
        return preview_request(payload, user, catalog, library)
    if action == "graph-preview":
        plan = {"source": "可视化编排", **validate_graph(payload.get("graph"), catalog)}
        return keep_preview(plan, user)
    if action != "execute":
        raise ValueError("未知操作")
    if not lock.acquire(False):
        return {"error": "已有运维任务运行中"}
    try:
        token = payload.get("token")
        if not isinstance(token, str):
            raise ValueError("计划标识无效")
        with guard:
            entry = pending_plans.get(token)
            if not entry or entry["owner"] != user or entry["expires"] <= time.monotonic():
                return {"error": "计划已失效，请重新生成"}
            if any(action not in catalog for action in entry["plan"]["actions"]):
                return {"error": "此会话无权执行该计划"}
            del pending_plans[token]
        return workflow_result(entry["plan"])
    finally:
        lock.release()


def sampler():
    while True:
        start = time.monotonic()
        try:
            recovery.consider(monitor())
        except Exception as ex:
            print("采样异常", type(ex).__name__, file=sys.stderr)
        time.sleep(max(0.5, 5 - (time.monotonic() - start)))


def identity(path):
    with guard:
        for p,g in list(grants.items()):
            if g["expires"]<time.time():del grants[p]
        if path.startswith(prefix):return prefix,"管理员","管理员"
        for p,g in grants.items():
            if path.startswith(p):return p,g["role"],g["name"]
    return "",None,None

def station(role,user):
    with guard:
        return dict(role=role,user=user,limits=state["limits"],alerts=state["alerts"][:],samples=samples[:],
                    logs=recent[-50:],audit=state["audit"][:] if role in ("管理员","运维员") else [],
                    grants=list(grants.values()) if role=="管理员" else [],ai=bool(key))

def change(payload,role,user):
    action=payload["action"]
    with guard:
        if role=="访客" or (role!="管理员" and action not in ("ack","work")):
            audit("拒绝越权操作","拒绝")
            return {"error":"权限不足"}
        if action=="limits":
            data=payload["limits"]
            if set(data)!=set(limits) or any(type(v) is not int or not 1<=v<=(100000 if k=="请求" else 100) for k,v in data.items()):raise ValueError()
            state["limits"]=data
            audit("修改阈值",str(data))
        elif action in ("ack","work"):
            item=next((a for a in state["alerts"] if a["id"]==payload["id"]),None)
            if not item or item["status"]!=("待确认" if action=="ack" else "已确认"):return {"error":"状态已变化，请刷新"}
            item.update(status="已确认" if action=="ack" else "处理中",owner=user)
            audit(item["k"]+" "+item["status"],item["id"])
        elif action=="grant":
            name=payload["name"]
            level=payload["role"]
            if not re.fullmatch(r"[\w-]{1,20}",name) or name in ("管理员","系统","采样器") or level not in ("运维员","访客"):raise ValueError()
            if any(g["name"]==name for g in grants.values()):return {"error":"名称已在使用"}
            p="/agent/"+secrets.token_urlsafe(28)+"/"
            grants[p]=dict(id=secrets.token_hex(8),role=level,name=name,expires=int(time.time())+28800)
            audit("创建 "+name,level)
            return {"link":"http://"+host+p}
        elif action=="revoke":
            p=next((p for p,g in grants.items() if g["id"]==payload["id"]),None)
            if not p:raise ValueError()
            audit("撤销 "+grants.pop(p)["name"])
        else:raise ValueError()
        return {"ok":True}

def database_query(sql, variables):
    command = ["docker", "compose", "exec", "-T", "db", "psql", "-XqAt",
               "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "logops"]
    for name, value in variables.items():
        command.extend(["-v", name + "=" + value])
    result = run(command, 25, input_text=(
        "BEGIN READ ONLY;\nSET LOCAL statement_timeout='12s';\n" + sql + "\nCOMMIT;\n"))
    if result.returncode:
        raise OSError("数据库查询失败，请确认服务处于 healthy")
    return json.loads(result.stdout)


class Handler(BaseHTTPRequestHandler):
    def session(self):
        return identity(self.path)

    def log_message(self,*args):pass
    def send(self,data,mime="application/json"):
        if not isinstance(data,bytes):data=json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Cache-Control","no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Frame-Options","DENY")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Type",mime+"; charset=utf-8")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        base,role,user=self.session()
        if self.headers.get("Host")!=host or not role:
            return self.send_error(404)
        parts = urlsplit(self.path[len(base):])
        name = parts.path
        if name in ("database", "database/rows"):
            if role == "访客":
                return self.send({"error": "数据库浏览仅限管理员与运维员"})
            try:
                if name == "database":
                    return self.send({**read_overview(database_query), "backups": backup_inventory(ROOT),
                                      "index_experiment": role in ("管理员", DEMO_ROLE)})
                params = parse_qs(parts.query, keep_blank_values=True)
                return self.send(read_rows(database_query, params.get("day", [""])[0],
                                           params.get("metric", [""])[0],
                                           params.get("page", ["1"])[0]))
            except ValueError as err:
                return self.send({"error": str(err)})
            except (OSError, subprocess.TimeoutExpired):
                return self.send({"error": "数据库暂时不可查询，请检查服务状态"})
        if name=="days":
            import datetime
            days={}
            with (ROOT/"data/logs/access.log").open(errors="replace") as stream:
                for line in stream:
                    m=re.match(r'^\S+ \S+ \S+ \[(\d\d)/(\w{3})/(\d{4}):(\d\d):(\d\d):\d\d [+-]\d{4}\] "[^"]*" (\d{3}) ',line)
                    if not m:continue
                    try:
                        d,month,y,h,mins,c=m.groups()
                        day=datetime.date(int(y),"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split().index(month)+1,int(d)).isoformat()
                        if int(h)>23 or int(mins)>59:continue
                    except ValueError:continue
                    if day not in days:
                        days[day]=[[0,0,0] for _ in range(288)]
                        if len(days)>31:del days[min(days)]
                    if day in days:
                        row=days[day][int(h)*12+int(mins)//5]
                        row[0]+=1
                        if c[0] in "45":row[int(c[0])-3]+=1
            return self.send(days)
        if name=="count":return self.send({"count":sum(not a.get("end") for a in state["alerts"])})
        if name=="station":return self.send(station(role,user))
        if name=="automation":return self.send(automation_view(role))
        if name=="progress" and role=="访客":return self.send([])
        if name=="metrics":return self.send({**monitor(),"ai":bool(key) and role in ("管理员", DEMO_ROLE)})
        if name=="history":return self.send(history())
        if name=="progress":return self.send(list(steps))
        if name not in FILES:return self.send_error(404)
        path=ROOT/"out"/FILES[name]
        content=path.read_bytes()
        if not name and key and role=="管理员":content=content.replace(b"<html ",b'<html data-ai="on" ',1)
        self.send(content,{"index.html":"text/html","summary.csv":"text/csv","report.md":"text/plain"}[path.name])
    def do_POST(self):
        global key
        base,role,user=self.session()
        actor.name=user
        route=self.path[len(base):]
        if (not role or route not in ("task","connect","station","diagnose","automation") or self.headers.get("Host")!=host or
                self.headers.get("Origin")!="http://"+host or self.headers.get_content_type()!="application/json"):
            return self.send_error(403)
        try:
            size=int(self.headers.get("Content-Length","0"))
            if not 0<size<=(24576 if route=="automation" else 4096):raise ValueError()
            payload=json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):raise ValueError()
            if role == DEMO_ROLE and route not in ("automation", "task", "diagnose"):
                return self.send_error(403)
            if route=="station":return self.send(change(payload,role,user))
            if route=="automation":
                try:
                    return self.send(automation_action(payload,role,user))
                except ValueError as err:
                    return self.send({"error": str(err)})
                except Exception:
                    return self.send({"error": "自动化操作失败，请检查任务记录"})
            if role=="访客" or (role=="运维员" and route!="task"):
                audit("拒绝 "+route,"拒绝")
                return self.send({"message":"权限不足"})
            q=payload["q"]
            if not isinstance(q,str) or not 0<len(q)<=360:raise ValueError()
        except (KeyError,TypeError,ValueError):return self.send_error(400)
        if not lock.acquire(False):return self.send({"message":"已有任务运行中。"})
        try:
            if route=="diagnose":
                if not key:return self.send({"message":"请先在 API 设置连接 DeepSeek。"})
                nums=json.loads(q)
                if not isinstance(nums,list) or len(nums)!=4 or not all(type(n) is int and 0<=n<=10**10 for n in nums):raise ValueError()
                audit("AI 故障诊断","请求")
                result=chat(key,[{"role":"user","content":"按观测、待验证原因、排查步骤分析这个时间窗。仅给三条短句，不得断言根因。请求、4xx、5xx、时间桶数分别为 "+str(nums)}])
                return self.send({"message":result["content"]})
            if route=="connect":
                audit("API 连接管理","请求")
                if q=="disconnect":
                    key=""
                    return self.send({"message":"已断开。","ok":True})
                if not re.fullmatch(r"sk-[a-zA-Z0-9_-]{14,180}",q):
                    return self.send({"message":"密钥格式无效。"})
                if not chat(q,[{"role":"user","content":"Reply only OK"}]).get("content"):
                    raise ValueError()
                key=q
                return self.send({"message":"已连接 DeepSeek","ok":True})
            if role == DEMO_ROLE:
                return self.send(ask(q, read_only=True))
            steps.clear()
            if role=="运维员":
                commands={"检查服务":"check","重新生成报告":"report","备份并恢复演练":"backup","重启网页":"restart","恢复服务":"repair","同步入库":"sync","轮转":"rotate","七天归档":"rotate","镜像对比":"compare"}
                if q not in commands:
                    audit("未授权指令","拒绝")
                    return self.send({"message":"请使用运维快捷操作。"})
                actions=[commands[q]]
                if q=="备份并恢复演练":actions.append("restore")
                return self.send(workflow_result({"source":"本机快捷操作","actions":actions}))
            result=ask(q)
            self.send({**result,"steps":list(steps)})
        except HTTPError as err:
            why={401:"密钥无效",402:"余额不足",429:"请求过于频繁"}.get(err.code,"服务暂时不可用")
            self.send({"message":f"DeepSeek {err.code} · {why}","steps":list(steps)})
        except Exception:
            self.send({"message":"连接或处理失败，请检查网络和任务记录。","steps":list(steps)})
        finally:lock.release()

if __name__=="__main__":
    parser=argparse.ArgumentParser(description="Logops 本机运维台")
    parser.add_argument("--ai",action="store_true",help="在终端隐藏输入新密钥")
    args=parser.parse_args()
    if not (ROOT/"out/index.html").is_file() or not (ROOT/"ops.sh").is_file():
        sys.exit("请在已部署的 logops 目录运行。")
    if args.ai and not sys.stdin.isatty():sys.exit("请在交互终端输入密钥。")
    candidate=getpass.getpass("DeepSeek API Key: ").strip() if args.ai else os.environ.pop("DEEPSEEK_API_KEY","")
    if candidate:
        try:
            if chat(candidate,[{"role":"user","content":"Reply only OK"}]).get("content"):key=candidate
        except Exception:print("未连上 DeepSeek，可在网页重试。")
        candidate=""
    prefix="/agent/"+secrets.token_urlsafe(28)+"/"
    with ThreadingHTTPServer(("127.0.0.1",0),Handler) as server:
        host="127.0.0.1:"+str(server.server_port)
        print("仅限本机，勿分享地址  http://"+host+prefix,flush=True)
        threading.Thread(target=sampler,daemon=True,name="station-sampler").start()
        try:server.serve_forever()
        except KeyboardInterrupt:pass
