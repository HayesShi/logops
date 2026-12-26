"""Real log parsing and worker threads with a deterministic replacement for the model."""
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import assistant as app
import socketserver
# The connection prompt can also be tested on Windows, without starting a Unix socket.
with patch.object(socketserver, "UnixStreamServer", getattr(socketserver, "UnixStreamServer", object), create=True):
    import classroom
from goal_agent import decision, query

ROLE = app.DEMO_ROLE
ID = "2026-12-20.Abc12345"


def call(name, **args):
    return {"tool": name, "why": "测试", "args": args}


class GoalTests(unittest.TestCase):
    def test_timed_goal(self):
        with patch.object(app, "scheduled_job", None), patch.object(app.threading, "Timer") as timer, \
                patch.object(app.goal_agent, "start", return_value={"id":"actual"}) as start:
            payload = dict(action="schedule", delay=10, q="检查报表")
            booked = app.automation_action(payload, ROLE, ROLE)["schedule"]
            self.assertEqual(booked["status"], "pending")
            self.assertEqual(timer.call_args.args[0], 10)
            self.assertIn("error", app.automation_action(payload, ROLE, ROLE))
            job = app.scheduled_job
            cancel = dict(action="cancel-schedule", id=booked["id"])
            self.assertIn("error", app.automation_action(cancel, "管理员", "管理员"))
            self.assertTrue(app.automation_action(cancel, ROLE, ROLE)["ok"])
            app.fire_schedule(job)
            start.assert_not_called()
            app.automation_action(payload, ROLE, ROLE)
            app.fire_schedule(app.scheduled_job)
            app.fire_schedule(app.scheduled_job)
            start.assert_called_once()
            self.assertEqual(app.automation_view(ROLE)["schedule"]["run"], "actual")

    def test_repeat_goal(self):
        with patch.object(app, "scheduled_job", None), patch.object(app.threading, "Timer") as timer, \
                patch.object(app.goal_agent, "start", return_value={"id":"actual"}) as start, \
                patch.object(app.time, "monotonic", return_value=100) as clock:
            data = dict(action="schedule", delay=0, interval=600, q="页面出错时查库")
            rec = app.automation_action(data, ROLE, ROLE)["schedule"]
            job = app.scheduled_job
            self.assertEqual(timer.call_args.args[0], 0)
            app.fire_schedule(job)
            self.assertEqual(timer.call_args.args[0], 600)
            clock.return_value = 1320
            app.fire_schedule(job)
            self.assertEqual(start.call_count, 2)
            self.assertEqual(job["view"]["runs"], 2)
            self.assertEqual(timer.call_args.args[0], 580)
            self.assertTrue(app.automation_action(dict(action="cancel-schedule", id=rec["id"]), ROLE, ROLE)["ok"])
            app.fire_schedule(job)
            self.assertEqual(start.call_count, 2)

    def test_repeat_health_expiry(self):
        with patch.object(app, "scheduled_job", None), patch.object(app.threading, "Timer") as timer, \
                patch.object(app, "key", ""), patch.object(app, "classroom_until", 500), \
                patch.object(app.time, "monotonic", return_value=100), \
                patch.object(app, "workflow_result", return_value={"workflow":{"id":"r"}}) as run:
            data = dict(action="schedule", delay=0, interval=600, health=True)
            for bad in (5, -1, 86401, True, 10.0):
                self.assertRaises(ValueError, app.automation_action, dict(data, interval=bad), ROLE, ROLE)
            app.automation_action(data, ROLE, ROLE)
            app.fire_schedule(app.scheduled_job)
            self.assertEqual(app.scheduled_job["view"]["status"], "finished")
            self.assertEqual(run.call_args.args[0]["actions"], ["check"])
            self.assertEqual(timer.call_count, 1)

    def test_timed_plan(self):
        with patch.object(app, "scheduled_job", None), patch.object(app.threading, "Timer"), \
                patch.object(app, "workflow_result", return_value={"workflow":{"id":"actual"}}) as run:
            plan = {"actions":["check"], "source":"测试"}
            with patch.dict(app.pending_plans, {"abc":{"plan":plan,"owner":ROLE,"expires":float("inf")}}):
                payload = dict(action="schedule", delay=8, token="abc")
                app.automation_action(payload, ROLE, ROLE)
                self.assertNotIn("abc", app.pending_plans)
                run.assert_not_called()
                app.fire_schedule(app.scheduled_job)
                run.assert_called_once()
                self.assertEqual(app.scheduled_job["view"]["status"], "started")

    def test_expiry_and_delay_limits(self):
        with patch.object(app, "classroom_until", 1), patch.object(app, "scheduled_job", None):
            for delay in (False, -1, 0, 100000, 5):
                self.assertRaises(ValueError, app.automation_action,
                                  dict(action="schedule",delay=delay,q="检查网页"), ROLE, ROLE)

    def test_online_waits_for_key_and_validates(self):
        sample = "sk-" + "x" * 18
        with patch.dict(classroom.os.environ, {"DEEPSEEK_API_KEY": ""}), \
                patch("builtins.print") as output, \
                patch.object(classroom.getpass, "getpass", side_effect=["", " ", "invalid", sample, sample]), \
                patch.object(app, "chat", side_effect=[OSError(), {"content":"OK"}]) as chat:
            classroom.connect_ai("--ai")
            self.assertEqual(chat.call_count, 2)
            self.assertEqual(app.key, sample)
            self.assertNotIn(sample, str(output.call_args_list))

    def test_explicit_offline(self):
        with patch.dict(classroom.os.environ, {"DEEPSEEK_API_KEY": "dummy"}), \
                patch("builtins.print"), patch.object(classroom.getpass, "getpass") as prompt, \
                patch.object(app, "chat") as chat:
            classroom.connect_ai("--offline")
            prompt.assert_not_called()
            chat.assert_not_called()
            self.assertFalse(app.key)

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        scope = patch.multiple(app, ROOT=root, state_path=root/"state.json", key="mock",
                               state={"audit": [], "workflows": [], "alerts": []},
                               active_goal=None, active_workflow=None, steps=[])
        scope.start()
        self.addCleanup(scope.stop)
        file = root/"data/logs/access.log"
        file.parent.mkdir(parents=True)
        file.write_text("bad\n" + "".join(
            f'192.0.2.1 - - [01/Nov/2026:{h}:00:00 +0800] "GET /{url}?secret=abc HTTP/1.1" {code} 123\n'
            for h, url, code in [("09","a",200),("10","b",503),("10","b",500),("11","a",404),
                                 ("18","b",200)]))

    def wait(self):
        self.assertTrue(app.lock.acquire(timeout=5))
        app.lock.release()
        return app.automation_view(ROLE)["workflows"][0]

    def run_goal(self, answers, **payload):
        it = iter(answers)
        self.messages = []

        def chat(secret, messages):
            self.messages.append(json.dumps(messages, ensure_ascii=False))
            reply = next(it)
            if callable(reply):
                reply = reply(messages)
            return {"content": json.dumps(reply)}

        with patch.object(app, "chat", chat):
            result = app.automation_action(dict(action="goal", q="分析异常", **payload), ROLE, ROLE)
            self.assertIn("id", result)
            return self.wait()

    def review_run(self, text, online=False, http=200):
        host = dict(services={"web":"healthy", "db":"healthy"}, memory=31, disk=12)
        with patch.object(app, "key", "mock" if online else ""), \
                patch.object(app, "monitor", return_value=host), \
                patch.object(app, "database_query", return_value={"total_rows":17}), \
                patch.object(app.goal_agent, "probe", return_value={"http":http}), \
                patch.object(app, "execute", side_effect=AssertionError("read-only")), \
                patch.object(app, "chat", return_value={"content":'{"ask":"选择操作？"}'}) as model:
            result = app.automation_action(dict(action="auto", q=text), ROLE, ROLE)
            self.assertIn("id", result)
            job = self.wait()
            self.assertEqual(model.called, online)
            return job

    def test_overview_from_plain_language(self):
        for text in ("展示一套完整的自动化运维全过程", "快上台了，整套系统帮我从头到尾过一遍", "带我看看整个运维流程"):
            job = self.review_run(text)
            self.assertEqual(job["status"], "ok")
            self.assertEqual({s["action"] for s in job["steps"]}, app.goal_agent.OVERVIEW)
            self.assertEqual(job["steps"][-1]["args"]["path"], "/b")
            self.assertIn("10 点", job["answer"])
            self.assertIn("17 行", job["answer"])
        self.assertFalse(app.goal_agent.review_scope("先别执行，展示完整运维流程"))
        self.assertFalse(app.goal_agent.review_scope("展示一套完整的自动化运维全过程，只生成计划"))

    def test_overview_reacts_to_findings(self):
        (app.ROOT/"data/logs/access.log").write_text("")
        job = self.review_run("完整演示运维", http=503)
        self.assertEqual([s["args"]["page"] for s in job["steps"] if s["action"]=="probe"], ["report","health"])
        self.assertIn("访问异常", job["answer"])
        self.assertEqual(sum(s["action"]=="query" for s in job["steps"]), 1)
        job = self.review_run("只看数据库有几行")
        self.assertEqual([s["action"] for s in job["steps"]], ["database"])

    def test_online_model_owns_scope_and_stop_condition(self):
        text = "展示一套完整的自动化运维全过程"
        with patch.object(app.goal_agent, "review_scope", side_effect=AssertionError("offline scope")), \
                patch.object(app.goal_agent, "review", side_effect=AssertionError("offline workflow")):
            for decisions, expected in (
                    ([call("alerts"), call("traffic", seconds=90)], ["alerts", "traffic"]),
                    ([call("query", group=["path"]), call("backups"), call("alerts")],
                     ["query", "backups", "alerts"])):
                answers = iter(decisions + [{"answer":"检查结束"}])
                with patch.object(app, "chat", side_effect=lambda *a: {"content":json.dumps(next(answers))}):
                    result = app.automation_action(dict(action="goal", q=text), ROLE, ROLE)
                    self.assertIn("id", result)
                    job = self.wait()
                    self.assertEqual(job["status"], "ok")
                    self.assertEqual([s["action"] for s in job["steps"]], expected)
            job = self.review_run(text, online=True)
            self.assertEqual(job["status"], "blocked")
            self.assertEqual(job["steps"], [])

    def test_pairing_stays_open_while_connecting(self):
        def connect():
            app.key = "mock"
        with patch.object(app, "key", ""), patch.object(classroom, "connect_ai", side_effect=connect), \
                patch.object(classroom.select, "select", return_value=([1], [], [])), \
                patch.object(sys, "stdin") as term, patch.object(classroom.time, "sleep") as wait, \
                patch.object(classroom.time, "monotonic", return_value=100):
            term.readline.return_value = "ai\n"
            classroom.wait_for_session(110)
            self.assertEqual(app.key, "mock")
            wait.assert_called_once_with(10)
            self.assertFalse(app.lock.locked())

    def test_drill_down(self):
        def second(messages):
            data = json.loads(messages[-1]["content"].split("）", 1)[1])
            return call("query", path=data["rows"][0]["path"], group=["hour"], sort="5xx")
        job = self.run_goal([call("query", group=["path"], sort="5xx"), second, {"answer":"结果"}])
        self.assertEqual(job["status"], "ok")
        self.assertEqual(job["steps"][1]["args"]["path"], "/b")
        self.assertEqual(job["steps"][1]["evidence"]["rows"][0]["hour"], 10)
        self.assertNotIn("secret=", self.messages[-1])
        self.assertNotIn("192.0", self.messages[-1])
        self.run_goal([call("query", path="/b"), {"answer":"继续"}], follow=job["id"])
        self.assertIn("/b", self.messages[0])
        self.assertIn("结果", self.messages[0])

    def test_hour_top_and_invalid_args_recovery(self):
        job = self.run_goal([call("query", group=["hour"], top=25),
                             call("query", group=["hour"], top=24), {"answer":"结果"}])
        self.assertEqual(job["status"], "ok")
        self.assertEqual(len(job["steps"]), 1)
        self.assertEqual(job["steps"][0]["args"]["top"], 24)
        self.assertIn("24", self.messages[1])
        self.assertRaises(ValueError, query, app.ROOT, {"group":["path"], "top":24})

    def test_database_only_rejects_extra_log_query(self):
        prompt = "我只想知道现在库里一共有多少条记录，别的都不用查。"
        with patch.object(app, "database_query", return_value={"total_rows":17}), \
                patch.object(app.goal_agent, "query", side_effect=AssertionError("extra log query")), \
                patch.object(app, "chat", side_effect=[{"content":json.dumps(x)} for x in
                        (call("query"), call("database"), {"answer":"17 行"})]):
            self.assertIn("id", app.automation_action(dict(action="goal", q=prompt), ROLE, ROLE))
            job = self.wait()
            self.assertEqual(job["status"], "ok")
            self.assertEqual([s["action"] for s in job["steps"]], ["database"])
        self.assertIn("probe", app.goal_agent.tool_scope("如果报表能打开就只查库里几行", set()))

    def test_filters(self):
        data = query(app.ROOT, dict(start=9, end=11, method="GET", group=["path"], sort="5xx_pct"))
        self.assertEqual([data["matched"], data["invalid"], data["rows"][0]["5xx_pct"]], [4,1,100])
        self.assertEqual(query(app.ROOT, {"status": "5xx"})["matched"], 2)
        self.assertEqual(query(app.ROOT, {"path": "/b", "start": 13})["rows"][0]["requests"], 1)
        for arg in ({"group":["ip"]}, {"top":100}, {"sql":"x"}, {"start":22, "end":0}):
            self.assertRaises(ValueError, query, app.ROOT, arg)

    def test_access(self):
        for role in ("访客", "运维员"):
            self.assertIn("error", app.automation_action(dict(action="goal", q="test"), role, "a"))
        with patch.object(app, "key", ""):
            self.assertIn("error", app.automation_action(dict(action="goal", q="test"), ROLE, ROLE))
        for action in (call("deploy"), call("probe",page="http://other"), call("check",cmd="x")):
            self.assertRaises(ValueError, decision, {"content": json.dumps(action)})
        with patch.object(app, "execute") as execute:
            job = self.run_goal([call("backup")]*3)
            self.assertEqual(job["status"], "blocked")
            execute.assert_not_called()

    def test_existing_backup(self):
        dump = app.ROOT/".logops/backups"/ID/"full.dump"
        dump.parent.mkdir(parents=True)
        dump.touch()
        with patch.object(app, "execute") as execute:
            job = self.run_goal([call("backups"), call("backup"), {"answer":"保留已有副本"}],
                                allow=["backup", "missing"])
            self.assertEqual(len(job["steps"]), 1)
            self.assertEqual(job["status"], "ok")
            execute.assert_not_called()

    def test_cannot_forge_backup(self):
        with patch.object(app, "execute") as execute:
            self.run_goal([call("restore", id=ID)]*3, allow=["restore"])
            execute.assert_not_called()

    def test_interrupt(self):
        ready, finish = threading.Event(), threading.Event()
        def wait_model(*args):
            ready.set()
            finish.wait(timeout=3)
            return {"content": json.dumps(call("check"))}
        with patch.object(app, "chat", wait_model), patch.object(app,"execute") as execute:
            result = app.automation_action(dict(action="goal", q="查查"), ROLE, ROLE)
            self.assertTrue(ready.wait(2))
            self.assertIn("error", app.automation_action(dict(action="goal", q="again"), ROLE, ROLE))
            app.automation_action(dict(action="stop-goal", id=result["id"]), ROLE, ROLE)
            finish.set()
            self.assertEqual(self.wait()["status"], "interrupted")
            execute.assert_not_called()

    def test_repeat_and_empty(self):
        job = self.run_goal([{"answer":"已完成"}, call("alerts"), call("alerts"), {"answer":"暂无告警"}])
        self.assertEqual(len(job["steps"]), 1)
        self.assertEqual(job["answer"], "暂无告警")


if __name__ == "__main__":
    unittest.main()
