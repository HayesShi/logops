"""Run with the default sample and a healthy Compose deployment. Uses only isolated copies."""
import sys
import statistics
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import assistant as app


def cli(*args):
    result = app.run(list(args))
    assert not result.returncode, result.stderr
    return result.stdout.strip()


def run(name, option):
    role=app.DEMO_ROLE
    job=app.automation_action(dict(action="lab-run",name=name,option=option),role,role)["lab"]
    deadline=time.monotonic()+68
    while job["status"]=="running" and time.monotonic()<deadline:
        time.sleep(.15)
        job=app.automation_action(dict(action="lab-status"),role,role)["lab"]
    assert job["status"]=="done",job
    return job["events"]


def main():
    web=cli("docker","compose","ps","-q","web")
    assert web
    for rows in (10000,50000,100000):
        events=run("shell",str(rows))
        assert [e["event"] for e in events]==["sample","trial","trial","trial","summary"]
        assert events[0]["rows"]==rows and events[0]["ips"]==48
        if rows==100000:
            assert events[0]["errors"]==24999
        for col in ["three_us","split_us","one_us"]:
            assert statistics.median(t[col] for t in events[1:4])==events[-1][col]
        print(rows,events[-1], flush=True)
    for mode in ("short","long"):
        events=run("docker",mode)
        assert events[0]["event"]=="container" and events[-1]["event"]=="cleaned"
        assert not cli("docker","ps","-aq","--filter","id="+events[0]["id"])
        probes=events[1:-1]
        assert probes[0]["http"]==probes[-1]["http"]==200
        assert all(p["ping"]==200 and p["status"]=="running" and p["restarts"]==0 for p in probes)
        assert all(p["http"]==503 for p in probes[1:-1])
        assert probes[-1]["streak"]==0 and probes[-1]["health"]=="healthy"
        assert sum(p["health"]=="unhealthy" for p in probes)==int(mode=="long")
        print(mode,[(p["http"],p["streak"],p["health"]) for p in probes],flush=True)
    assert cli("docker","compose","ps","-q","web")==web
    print(cli("./check.sh"))


if __name__=="__main__":
    main()
