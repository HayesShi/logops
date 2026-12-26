"""Fixed project diagnostics shared by the visual editor and the goal agent."""
import os
import re
import statistics
import time
from pathlib import Path

# label, category, effect, local intent. No model-provided commands, paths or SQL.
HOST, WEB, DB, LOG, OPS = "主机与容器", "网页与流量", "PostgreSQL", "日志与报表", "巡检与备份"
READERS = {
    "live": ("查看运行状态", HOST, "读取主机资源使用率和 Web、数据库的最新状态。", r"运行状态|资源使用率"),
    "containers": ("容器重启与 OOM", HOST, "检查本项目两个容器的重启计数、退出码和 OOM 标记。", r"容器重启|重启次数|OOM|内存被杀"),
    "load": ("CPU 负载与排队", HOST, "对照逻辑核数查看 1、5、15 分钟平均负载和可运行任务数。", r"CPU *负载|平均负载|负载过高|负载与排队"),
    "capacity": ("磁盘与 inode", HOST, "检查项目所在文件系统剩余空间和可用文件节点。", r"磁盘|空间不足|inode"),
    "pressure": ("资源阻塞压力", HOST, "读取 Linux PSI，查看过去 10 秒和 60 秒 CPU、内存、I/O 的等待占比。", r"资源阻塞|资源压力|IO 等待|I/O 等待|PSI"),
    "sockets": ("TCP 连接占用", HOST, "查看本机 TCP 在用套接字、孤儿套接字和 TIME_WAIT 数量。", r"TCP|TIME_WAIT|套接字"),
    "probe": ("实测网页", WEB, "从服务器本机请求报表页，记录 HTTP 状态和响应时间。", r"实测网页|探测网页|网页可用性"),
    "latency": ("响应时间采样", WEB, "连续请求本机报表 5 次，统计成功数、响应时间中位数和最慢值。", r"延迟|响应时间|响应慢|加载慢|网页很慢"),
    "traffic": ("近期请求量", WEB, "汇总最近 5 分钟已采集的 Web 访问量和 4xx、5xx 次数。", r"近期流量|近期请求|实时流量"),
    "trend": ("流量环比", WEB, "比较最近 5 分钟与前 5 分钟的请求量和 5xx，标明采样覆盖情况。", r"流量环比|流量对比|流量突增"),
    "slo": ("5xx 错误率", WEB, "用最近 5 分钟已有采样计算 5xx 占比，和目标上限比较。无请求时不判达标。", r"错误率|5xx 占比|SLO"),
    "database": ("核对数据库", DB, "统计指标表行数、最近入库日期和各类指标条数。", r"核对数据库|指标表行数|数据库概况"),
    "connections": ("数据库连接余量", DB, "对照 PostgreSQL 连接上限，看全实例客户端数和本库空闲事务。", r"数据库连接|连接池|连接余量|连接数"),
    "locks": ("锁等待与长事务", DB, "统计本库阻塞会话及持续超过 60 秒的事务，隐藏 SQL 和用户信息。", r"锁等待|长事务|锁表|数据库阻塞|卡锁"),
    "dbstats": ("缓存与回滚统计", DB, "读取本库自统计重置以来的缓存命中率、事务回滚、死锁和临时文件量。", r"缓存命中|缓存与回滚|死锁|回滚统计|临时文件"),
    "vacuum": ("指标表维护状态", DB, "查看估算有效行、死元组及上次清理与统计分析时间，不触发维护。", r"表维护|死元组|vacuum|表膨胀"),
    "query": ("分析访问日志", LOG, "统计项目离线日志，默认按页面列出 5xx 次数最多的五项。", r"分析访问日志|日志排行"),
    "history": ("比较归档", LOG, "读取最近七份归档的请求总量和 5xx 数。", r"比较归档|历史趋势"),
    "freshness": ("报表新鲜度", LOG, "核对输入日志和三份输出的修改时间，识别缺失、空文件和过期报表。", r"报表新鲜度|报表过期|报表没更新"),
    "reconcile": ("报表与数据库对账", LOG, "比较当前 CSV 与数据库最新一天的请求总数和状态码分布。", r"对账|报表与数据库|数据一致性"),
    "alerts": ("排查告警", OPS, "查看最近八条告警及处理状态。", r"近期告警|排查告警|查看告警"),
    "backups": ("备份清单", OPS, "检查最近六份备份及已有验证结果，不创建副本。", r"备份清单|备份列表|备份记录"),
}
GROUPS = dict(check=OPS, report=LOG, backup=OPS, restore=OPS, acceptance=WEB)
GATE = "从本机验证健康接口、报表、CSV 和 Markdown，任一未返回 HTTP 200 就停止后续步骤。"
PAGES = {"report":"报表页", "health":"健康接口", "csv":"CSV", "markdown":"Markdown"}
OPTIONS = {
    "probe": ("page", "检测目标", PAGES),
    "latency": ("page", "采样目标", PAGES),
    "traffic": ("seconds", "统计范围", {300:"5 分钟", 60:"1 分钟", 900:"15 分钟"}),
    "trend": ("seconds", "每个时段", {300:"5 分钟", 60:"1 分钟", 900:"15 分钟"}),
    "slo": ("limit", "5xx 上限", {1:"1%", 0.1:"0.1%", 2:"2%", 5:"5%"}),
    "query": ("sort", "按页面排行", {"5xx":"服务端错误数", "4xx":"客户端错误数", "requests":"请求量", "bytes":"响应字节数"}),
}


def matches(text):
    for key, (_, _, _, pattern) in READERS.items():
        if re.search(pattern, text, re.I):
            yield key


# Rule IDs are the only persisted input. Predicates never evaluate user expressions.
RULES = {
    "probe": {"up": ("HTTP 200", lambda e: e["http"] == 200),
              "down": ("非 200 或无响应", lambda e: e["http"] != 200)},
    "latency": {"all_ok": ("5 次请求都成功", lambda e: e["成功次数"] == 5),
                "failed": ("有请求失败", lambda e: e["成功次数"] < 5),
                "slow": ("最慢响应超过 500 ms", lambda e: (e["成功最慢（ms）"] or 0) > 500)},
    "live": {"healthy": ("两个服务都健康", lambda e: all(e["services"].get(k)=="healthy" for k in ("web","db"))),
             "unhealthy": ("服务异常或未知", lambda e: any(e["services"].get(k)!="healthy" for k in ("web","db")))},
    "traffic": {"errors": ("有 5xx", lambda e: e["5xx"]>0),
                "empty": ("采样期间没有请求", lambda e: e["samples"]>0 and e["requests"]==0)},
    "slo": {"breach": ("错误率超过上限", lambda e: e["采样结果"]=="超过上限"),
            "within": ("有请求且未超标", lambda e: e["采样结果"]=="未超过上限")},
    "backups": {"missing": ("未找到备份", lambda e: not e["recent"]),
                "exists": ("已存在备份", lambda e: bool(e["recent"]))},
    "locks": {"blocked": ("有阻塞会话", lambda e: e["被阻塞会话"]>0),
              "long": ("有长事务", lambda e: e["超过 60 秒的事务"]>0)},
    "database": {"populated": ("指标表有数据", lambda e: e["total_rows"]>0),
                 "empty": ("指标表为空", lambda e: e["total_rows"]==0)},
    "freshness": {"stale": ("报表缺失、为空或过期", lambda e: any(v!="不早于日志" for v in e.values()))},
    "reconcile": {"match": ("对账一致", lambda e: e["总量与状态码分布"]=="一致"),
                  "diff": ("对账不一致", lambda e: e["总量与状态码分布"]=="不一致")},
    "capacity": {"low": ("可用空间不足 5 GiB", lambda e: e["磁盘可用（GiB）"]<5)},
    "connections": {"low": ("理论剩余连接少于 10", lambda e: e["理论剩余（含预留）"]<10)},
}


def metadata(action, title, effect):
    group = READERS[action][1] if action in READERS else GROUPS.get(action, "管理员操作")
    item = dict(action=action, title=title, group=group, description=effect, readonly=action in READERS)
    item["rules"] = {rule: entry[0] for rule, entry in RULES.get(action, {}).items()}
    if action in OPTIONS:
        key, label, choices = OPTIONS[action]
        item["option"] = dict(key=key, label=label, choices=list(choices.items()))
    return item


def describe(action, args, default):
    if not args or action not in OPTIONS:
        return default
    key, _, choices = OPTIONS[action]
    value = choices[args[key]]
    if action == "slo":
        return f"统计最近 5 分钟的 5xx 占比，和 {value} 上限比较。"
    if action == "query":
        return f"按页面统计离线日志，显示{value}最多的五项。"
    for word in ("报表页", "报表", "5 分钟"):
        # Keep the displayed scope consistent with the selected target.
        if word in default:
            return default.replace(word, value)
    return default


def arguments(action, args):
    if not isinstance(args, dict):
        raise ValueError("Worker 参数格式无效")
    if not args:
        return {}
    if action in OPTIONS:
        key, _, choices = OPTIONS[action]
        if set(args) == {key} and any(type(v) is type(args[key]) and v == args[key] for v in choices):
            return {key: args[key]}
    raise ValueError("请选择该节点支持的参数")


SQL = {
    "connections": """
        SELECT json_build_object(
          '实例连接上限', current_setting('max_connections')::int,
          '实例客户端数', count(*),
          '本库活跃连接（不含本次）', count(*) FILTER (WHERE datname=current_database() AND state='active' AND pid<>pg_backend_pid()),
          '本库事务中空闲', count(*) FILTER (WHERE datname=current_database() AND state LIKE 'idle in transaction%'))
        FROM pg_stat_activity WHERE backend_type='client backend';""",
    "locks": """
        SELECT json_build_object(
          '被阻塞会话', count(*) FILTER (WHERE cardinality(pg_blocking_pids(pid))>0),
          '超过 60 秒的事务', count(*) FILTER (WHERE now()-xact_start>interval '60 seconds'),
          '最长事务（秒）', round(extract(epoch FROM max(now()-xact_start))))
        FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid();""",
    "dbstats": """
        SELECT json_build_object('统计重置',stats_reset,'缓存命中率（%）',
          round(100.0*blks_hit/nullif(blks_hit+blks_read,0),2),'已提交',xact_commit,
          '回滚',xact_rollback,'死锁',deadlocks,'临时文件（字节）',temp_bytes)
        FROM pg_stat_database WHERE datname=current_database();""",
    "vacuum": """
        SELECT json_build_object('估算有效行',n_live_tup,'估算死元组',n_dead_tup,
          '最近清理',greatest(last_vacuum,last_autovacuum),'最近分析',greatest(last_analyze,last_autoanalyze))
        FROM pg_stat_user_tables WHERE schemaname='public' AND relname='metrics';""",
    "reconcile": """
        SELECT json_build_object('day',max(day),'total',max(n) FILTER (WHERE metric='total_requests'),
          'codes',json_object_agg(key,n) FILTER (WHERE metric='status_code'))
        FROM public.metrics WHERE day=(SELECT max(day) FROM public.metrics);"""
}


def windows(app, seconds, count):
    now = int(time.time())
    with app.guard:
        rows = list(app.samples)
    result = []
    for i in range(count):
        end = now - i * seconds
        subset = [r for r in rows if end-seconds < r[0] <= end]
        requests = sum(r[1] for r in subset)
        errors = sum(r[2] for r in subset)
        result.append({"采样数": len(subset), "首末样本间隔（秒）": subset[-1][0]-subset[0][0] if subset else None,
                       "请求": requests, "5xx": errors,
                       "5xx 占比（%）": round(100*errors/requests, 4) if requests else None})
    return result


def container_stats(app):
    data = {}
    for service in ("web", "db"):
        found = app.run(["docker", "compose", "ps", "-a", "-q", service])
        cid = found.stdout.strip()
        if found.returncode or not re.fullmatch("[a-f0-9]{12,64}", cid):
            data[service] = "无法确认容器" if found.returncode or cid else "未创建"
            continue
        info = app.run(["docker", "inspect", "--type", "container", "--format",
                        "{{.RestartCount}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.State.Status}}", cid])
        fields = info.stdout.strip().split()
        if info.returncode or len(fields) != 4:
            raise OSError("读取容器状态失败")
        restarts, code, oom, state = fields
        data[service] = {"状态": state, "重启次数": int(restarts), "退出码": int(code), "OOM": oom == "true"}
    return data


def diagnose(app, tool, args, probe):
    if tool in SQL:
        row = app.database_query(SQL[tool], {})
        if tool == "connections":
            row["理论剩余（含预留）"] = row["实例连接上限"] - row["实例客户端数"]
        if tool == "reconcile":
            csv = app.summary()
            total = csv.get("total_requests")
            codes = csv.get("status_code")
            if total is None or row["total"] is None or codes is None or row["codes"] is None:
                verdict = "缺少可比数据"
            else:
                verdict = "一致" if total == row["total"] and codes == row["codes"] else "不一致"
            return {"数据库日期": row["day"], "数据库请求数": row["total"], "CSV 请求数": total,
                    "总量与状态码分布": verdict}
        return row
    if tool == "containers":
        return container_stats(app)
    if tool == "load":
        one, five, fifteen, queue, *_ = Path("/proc/loadavg").read_text().split()
        return {"逻辑核数": os.cpu_count(), "1 分钟": float(one), "5 分钟": float(five),
                "15 分钟": float(fifteen), "可运行任务": int(queue.split("/")[0])}
    if tool == "capacity":
        fs = os.statvfs(app.ROOT)
        return {"磁盘可用（GiB）": round(fs.f_bavail*fs.f_frsize/1024**3, 2),
                "inode 剩余": fs.f_favail if fs.f_files else None,
                "inode 使用率（%）": round(100*(1-fs.f_ffree/fs.f_files), 2) if fs.f_files else None}
    if tool == "pressure":
        readings = {}
        for name in ("cpu", "memory", "io"):
            path = Path("/proc/pressure") / name
            if not path.is_file():
                readings[name] = "内核未提供 PSI"
                continue
            line = path.read_text().splitlines()[0]
            readings[name] = {k+"（%）": float(v) for k,v in re.findall(r"(avg10|avg60)=([\d.]+)", line)}
        return readings
    if tool == "sockets":
        line = next(t for t in Path("/proc/net/sockstat").read_text().splitlines() if t.startswith("TCP:"))
        fields = line.split()[1:]
        stats = dict(zip(fields[::2], fields[1::2]))
        return {"在用": int(stats["inuse"]), "TIME_WAIT": int(stats["tw"]), "孤儿套接字": int(stats["orphan"])}
    if tool == "freshness":
        source = (app.ROOT/"data/logs/access.log").stat().st_mtime
        files = {}
        for name in ("index.html", "summary.csv", "report.md"):
            path = app.ROOT/"out"/name
            if path.is_symlink() or not path.is_file():
                files[name] = "缺失或非普通文件"
                continue
            info = path.stat()
            files[name] = "空文件" if not info.st_size else "早于日志" if info.st_mtime < source else "不早于日志"
        return files
    if tool == "latency":
        page = args.get("page", "report")
        samples = [probe(app.ROOT, page) for _ in range(5)]
        times = [s["ms"] for s in samples if s["http"] == 200]
        return {"本机": PAGES[page], "HTTP 状态": [s["http"] for s in samples], "成功次数": len(times),
                "成功中位数（ms）": statistics.median(times) if times else None, "成功最慢（ms）": max(times, default=None)}
    if tool in ("trend", "slo"):
        seconds = args.get("seconds", 300)
        current, *previous = windows(app, seconds, 2 if tool == "trend" else 1)
        data = {"时段长度（秒）": seconds, "最近时段": current}
        if previous:
            data["上一时段"] = previous[0]
            if any((r["首末样本间隔（秒）"] or 0) < seconds-10 for r in [current, *previous]):
                data["提示"] = "采样覆盖不足，不宜判断趋势"
        else:
            limit = args.get("limit", 1)
            n = current["请求"]
            data.update({"上限（%）":limit, "采样结果": "没有请求" if not n else
                         "超过上限" if current["5xx"]*100 > limit*n else "未超过上限"})
        return data
    raise ValueError("未注册的诊断动作")
