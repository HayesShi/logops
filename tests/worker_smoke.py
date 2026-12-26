"""Opt-in inspection of an already running Linux deployment. No model or write workers."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import assistant as app


def main():
    # Use an isolated history and do not publish test runs to the classroom.
    app.save = lambda: None
    app.audit = lambda *args: None
    app.monitor()
    role = app.DEMO_ROLE
    graph = app.linear_graph([*app.wc.READERS, "acceptance"], app.DEMO_TASKS)
    plan = app.automation_action({"action":"graph-preview", "graph":graph}, role, role)
    result = app.automation_action({"action":"execute", "token":plan["token"]}, role, role)
    for step in result["steps"]:
        print(step["title"], step["status"])
    if result["workflow"]["status"] != "ok":
        raise SystemExit("有节点未通过，请检查服务与报表。")
    print(len(result["steps"]), "项采集及验收通过。诊断发现请在工作台查看。")


if __name__ == "__main__":
    main()
