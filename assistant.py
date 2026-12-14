import argparse, csv, getpass, json, os, re, secrets, shutil, subprocess, sys
import time, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path.cwd()
FILES = {"": "index.html", "summary.csv": "summary.csv", "report.md": "report.md"}
TASKS = {
    "check": ("巡检", ["./check.sh"], r"检查|巡检|健康|诊断|检测|check"),
    "report": ("生成报告", ["./analyze.sh","--log","data/logs/access.log","--top","10","--out","out"], r"重新生成|生成报告|生成报表|更新报|刷新报|report"),
    "backup": ("全库备份", ["./ops.sh","backup"], r"备份|backup"),
    "restore": ("临时库恢复演练", ["./ops.sh","restore"], r"恢复演练|还原演练|验证备份|restore"),
    "sync": ("同步入库", ["./ops.sh","sync"], r"同步|入库|sync"),
    "rotate": ("七天归档", ["./ops.sh","rotate"], r"归档|轮转|rotate"),
    "deploy": ("部署", ["./deploy.sh"], r"部署|deploy"),
    "compare": ("镜像对比", ["./ops.sh","compare"], r"对比镜像|镜像对比|比较镜像|compare"),
    "restart": ("重启网页", ["docker","compose","restart","web"], r"重启网页|重启服务|重启web"),
    "repair": ("恢复 Web 并复查", ["docker","compose","up","-d","--no-build","--pull","never","--wait","web"],r"修复|恢复服务|恢复网页|恢复web|拉起|启动服务"),
}
lock=threading.Lock()
sample_lock=threading.Lock()
live={}
last_cpu=None
key=""
steps=[]

def run(cmd,timeout=12):
    return subprocess.run(cmd,cwd=ROOT,capture_output=True,text=True,errors="replace",
        timeout=timeout,stdin=subprocess.DEVNULL,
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

def record(title,status,detail=""):
    steps.append({"title":title,"status":status,"detail":detail[:350]})

def execute(action):
    global live
    title,cmd,_=TASKS[action]
    record(title,"running")
    ok=False
    detail=""
    try:
        proc=run(cmd,210)
        ok=proc.returncode==0
        if ok and action in ("restart","repair"):
            ready=run(["docker","compose","up","-d","--no-build","--pull","never","--wait","--wait-timeout","55","web"],70)
            ok=ready.returncode==0 and run(["./check.sh"]).returncode==0
            if ok:detail="Web 健康检查和系统巡检通过"
        elif ok and action in ("check","backup","restore","rotate","compare"):
            detail=proc.stdout.strip().splitlines()[-1][:300] if proc.stdout.strip() else ""
        if not ok:detail="检查 out/alert.log 或 docker compose ps"
    except (OSError,subprocess.TimeoutExpired):
        detail="超时或缺少依赖，请检查服务状态"
    live.pop("time",None)
    audit(title,"成功" if ok else "失败")
    steps[-1]={"title":title,"status":"ok" if ok else "error","detail":detail}
    return ok

def chat(secret,messages,tools=None):
    body={"model":"deepseek-flash","thinking":{"type":"disabled"},"max_tokens":600,"messages":messages}
    if tools:body["tools"]=tools
    req=Request("https://api.deepseek.com/chat/completions",json.dumps(body).encode(),
        {"Authorization":"Bearer "+secret,"Content-Type":"application/json"})
    with urlopen(req,timeout=35) as r:
        return json.load(r)["choices"][0]["message"]

def ask(q):
    if re.search(r"sk-[A-Za-z0-9_-]{10,}",q):return {"message":"请用密钥设置连接，不要在聊天框粘贴密钥。"}
    data=summary()
    allowed=[k for k,(_,_,pattern) in TASKS.items() if re.search(pattern,q,re.I)]
    if re.search(r"不要|禁止|暂不|别|无需|不执行|不需要|取消|如何|怎么|能否|能不能|可不可以|为什么|原理|[?？]",q):
        allowed=[]
    done={}
    if not key:
        for action in allowed:
            done[action]=execute(action)
            if not done[action] and not(action=="check" and "repair" in allowed):break
        if done:
            return {"message":"任务已结束，请核对上方结果。" if not all(done.values()) else "已完成。","refresh":any(done.get(x) for x in ("report","deploy"))}
        error=bool(re.search("5xx|错误|故障",q,re.I))
        series=data["hourly_5xx"] if error else list(data["hourly_requests"].values())
        return {"message":f"本机统计 · {'5xx' if error else '请求'}共 {sum(series):,} 次。峰值在 {series.index(max(series)):02}:00，共 {max(series):,} 次。"}
    snapshot=monitor()
    info={k:v for k,v in snapshot.items() if k!="logs"}
    info["report"]=data
    info["history"]=history()
    messages=[{"role":"system","content":"你是 Logops 的中文运维助手。报告是离线输入，实时指标来自主机。根据数据给出简洁结论，不虚构原因。只在用户明确要求执行时调用工具。未收到成功结果不得声称执行过。禁止索要密钥。"},
              {"role":"user","content":json.dumps({"question":q,"data":info},ensure_ascii=False)}]
    for turn in range(4):
        available=[k for k in allowed if k not in done] if turn<3 else []
        tools=[{"type":"function","function":{"name":k,"description":TASKS[k][0],
            "parameters":{"type":"object","properties":{},"additionalProperties":False}}} for k in available]
        msg=chat(key,messages,tools)
        calls=msg.get("tool_calls") or []
        if not calls:
            return {"message":msg.get("content") or "未返回文字。","refresh":any(done.get(x) for x in ("report","deploy"))}
        messages.append({"role":"assistant","content":msg.get("content") or "","tool_calls":calls})
        for c in calls:
            action=c["function"]["name"]
            result={"error":"未授权或已执行"}
            if action in available and action not in done and json.loads(c["function"]["arguments"] or "{}")=={}:
                done[action]=execute(action)
                result={"success":done[action],"services":monitor()["services"]}
            messages.append({"role":"tool","tool_call_id":c["id"],"content":json.dumps(result)})
    return {"message":"已达到本轮任务上限，请核对执行记录。"}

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

def sampler():
    while True:
        start=time.monotonic()
        try:monitor()
        except Exception as ex:print("采样异常",type(ex).__name__,file=sys.stderr)
        time.sleep(max(0.5,5-(time.monotonic()-start)))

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
                    logs=recent[-50:],audit=state["audit"][:] if role!="访客" else [],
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

class Handler(BaseHTTPRequestHandler):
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
        base,role,user=identity(self.path)
        if self.headers.get("Host")!=host or not role:
            return self.send_error(404)
        name=self.path[len(base):]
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
        if name=="progress" and role=="访客":return self.send([])
        if name=="metrics":return self.send({**monitor(),"ai":bool(key) and role=="管理员"})
        if name=="history":return self.send(history())
        if name=="progress":return self.send(list(steps))
        if name not in FILES:return self.send_error(404)
        path=ROOT/"out"/FILES[name]
        content=path.read_bytes()
        if not name and key and role=="管理员":content=content.replace(b"<html ",b'<html data-ai="on" ',1)
        self.send(content,{"index.html":"text/html","summary.csv":"text/csv","report.md":"text/plain"}[path.name])
    def do_POST(self):
        global key
        base,role,user=identity(self.path)
        actor.name=user
        route=self.path[len(base):]
        if (not role or route not in ("task","connect","station","diagnose") or self.headers.get("Host")!=host or
                self.headers.get("Origin")!="http://"+host or self.headers.get_content_type()!="application/json"):
            return self.send_error(403)
        try:
            size=int(self.headers.get("Content-Length","0"))
            if not 0<size<=4096:raise ValueError()
            payload=json.loads(self.rfile.read(size))
            if route=="station":return self.send(change(payload,role,user))
            if role=="访客" or (role!="管理员" and route!="task"):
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
            steps.clear()
            if role=="运维员":
                commands={"检查服务":"check","重新生成报告":"report","备份并恢复演练":"backup","重启网页":"restart","恢复服务":"repair","同步入库":"sync","轮转":"rotate","七天归档":"rotate","镜像对比":"compare"}
                if q not in commands:
                    audit("未授权指令","拒绝")
                    return self.send({"message":"请使用运维快捷操作。"})
                ok=execute(commands[q])
                if ok and q=="备份并恢复演练":ok=execute("restore")
                return self.send({"message":"已完成" if ok else "失败","steps":list(steps)})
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
