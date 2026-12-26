"""Regression tests for workflow ordering, artifact binding and Web recovery."""
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import assistant as app
from automation import RecoverySupervisor, build_plan, recover_web, requested_actions

BACKUP = "2026-12-20.Abc12345"


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_state = app.state
        self.old_path = app.state_path
        self.old_key = app.key
        self.old_active = app.active_workflow
        app.state_path = Path(self.temp.name) / "station.json"
        app.state = {"limits": app.limits.copy(), "alerts": [], "audit": [],
                     "recoveries": [], "workflows": []}
        app.key = ""
        app.active_workflow = None
        app.pending_plans.clear()
        app.steps.clear()

    def tearDown(self):
        app.state, app.state_path, app.key = self.old_state, self.old_path, self.old_key
        app.active_workflow = self.old_active
        app.pending_plans.clear()
        app.steps.clear()
        self.temp.cleanup()

    def operation(self, command, timeout):
        if command == ["./ops.sh", "backup"]:
            return SimpleNamespace(returncode=0, stdout=f"全库备份 .logops/backups/{BACKUP}/full.dump\n")
        return SimpleNamespace(returncode=0, stdout="PASS\n")

    def test_model_order_and_allowlist(self):
        question = "备份并恢复演练"
        model = Mock(return_value={"content": '{"actions":["restore","backup"]}'})
        plan = build_plan(question, app.TASKS, "fixture", model)
        self.assertEqual(plan["actions"], ["backup", "restore"])
        self.assertIn("DeepSeek", plan["source"])
        model.return_value = {"content": '{"actions":["restore","restart"]}'}
        self.assertEqual(build_plan(question, app.TASKS, "fixture", model)["actions"], ["backup", "restore"])
        self.assertIn("本机", build_plan(question, app.TASKS, "fixture", model)["source"])
        self.assertEqual(requested_actions("不要重启服务，只读检查", app.TASKS), [])
        self.assertEqual(requested_actions("验证备份", app.TASKS), ["restore"])
        self.assertEqual(build_plan("生成运维报告，同步入库", app.TASKS)["actions"], ["report", "sync"])

    def test_preview_execute_exact_artifact_and_replay(self):
        with patch.object(app, "run", side_effect=self.operation) as run:
            plan = app.automation_action({"action": "preview", "q": "备份并恢复演练"}, "管理员", "管理员")
            self.assertFalse(run.called)
            denied = app.automation_action({"action": "execute", "token": plan["token"]}, "运维员", "member")
            self.assertIn("error", denied)
            result = app.automation_action({"action": "execute", "token": plan["token"]}, "管理员", "管理员")
            self.assertEqual(result["workflow"]["status"], "ok")
            self.assertEqual([call.args[0] for call in run.call_args_list],
                             [["./ops.sh", "backup"], ["./ops.sh", "restore", BACKUP]])
            self.assertEqual(result["steps"][0]["backup_id"], BACKUP)
            self.assertIn("error", app.automation_action(
                {"action": "execute", "token": plan["token"]}, "管理员", "管理员"))
            self.assertEqual(run.call_count, 2)
            data = json.loads(app.state_path.read_text(encoding="utf8"))
            self.assertEqual(data["workflows"][0]["status"], "ok")

    def test_plain_language_preview_and_revision(self):
        original = "我怕哪天系统出问题，之前的数据就全没了。你帮我存一份，再试试看能不能找回来，别影响我现在用的。"
        def preview(q, previous=None):
            payload = {"action": "preview", "q": q, "previous": previous}
            return app.automation_action(payload, "管理员", "管理员")

        with patch.object(app, "run") as run:
            first = preview(original)
            self.assertEqual([s["action"] for s in first["steps"]], ["check", "backup", "restore"])
            self.assertIn("本次新备份", first["steps"][-1]["effect"])
            second = preview("去掉最后一步", first["token"])
            self.assertEqual([s["action"] for s in second["steps"]], ["check", "backup"])
            self.assertNotIn(first["token"], app.pending_plans)
            third = preview("只保留备份", second["token"])
            self.assertEqual([s["action"] for s in third["steps"]], ["backup"])
            self.assertEqual([s["action"] for s in preview("不要重启服务，只读检查")["steps"]], ["check"])
            self.assertEqual([s["action"] for s in preview("帮我存一份数据库")["steps"]], ["backup"])
            self.assertEqual([s["action"] for s in preview("验证上次的备份，别覆盖原库")["steps"]], ["restore"])
            with self.assertRaises(ValueError):
                preview("用上次的备份覆盖原库")
            self.assertNotIn("token", preview("帮我搞定"))
            run.assert_not_called()

    def test_distinct_plain_language_goals(self):
        requests = [
            ("看看多少人来过，大家都看了些啥", ["report"]),
            ("网页打不开了，先别重启", ["check"]),
            ("帮我整理一份访问报告", ["report"]),
            ("先帮我看看哪儿有问题，再把这两天有多少人来过、大家都看了些啥，整理一份给我。"
             "你帮我存一份，再找个别的地方试试看能不能找回来，别动我现在用的这份。",
             ["check", "report", "backup", "restore"]),
        ]
        for question, actions in requests:
            self.assertEqual(build_plan(question, app.TASKS)["actions"], actions)

    def test_semantic_planning_and_clarification(self):
        question = "上线前我想给自己留条后路，能帮忙吗？"
        model = Mock(return_value={"content": json.dumps({"actions": ["backup"], "goal": "保存当前数据"})})
        plan = build_plan(question, app.TASKS, "fixture", model)
        self.assertEqual(plan["actions"], ["backup"])
        self.assertEqual(plan["goal"], "保存当前数据")
        self.assertEqual(json.loads(model.call_args.args[1][1]["content"])["question"], question)
        model.return_value = {"content": '{"actions":[],"clarify":"哪一页打不开？"}'}
        self.assertIn("clarify", build_plan("坏了", app.TASKS, "fixture", model))
        for value in ('{"actions":["restart","backup"]}', '{"actions":["shell"]}', 'invalid'):
            model.return_value = {"content": value}
            plan = build_plan("帮我存一份，别重启服务", app.TASKS, "fixture", model)
            self.assertEqual(plan["actions"], ["backup"])
            self.assertIn("本机", plan["source"])
        model.reset_mock()
        with self.assertRaises(ValueError):
            build_plan("sk-1234567890abcdef", app.TASKS, "fixture", model)
        model.assert_not_called()

    def test_classroom_can_preview_but_cannot_run_privileged_actions(self):
        role = app.DEMO_ROLE
        def demo(payload):
            return app.automation_action(payload, role, role)

        with patch.object(app, "run") as run:
            self.assertIn("error", demo({"action": "recovery", "enabled": True}))
            with self.assertRaises(ValueError):
                demo({"action": "save-worker", "name": "发布", "actions": ["deploy"]})
            with self.assertRaises(ValueError):
                demo({"action": "graph-preview", "graph": app.linear_graph(["restart"], app.TASKS)})
            preview = demo({"action": "preview", "q": "先检查网站，整理访问量，帮我存一份，再试试能不能找回来"})
            self.assertEqual([s["action"] for s in preview["steps"]], ["check","report","backup","restore"])
            with patch.object(app, "summary", return_value={"hourly_requests":{"00":12}}):
                self.assertNotIn("workflow", app.ask("重启网页", read_only=True))
            run.assert_not_called()

    def test_failed_and_unidentified_backups_stop_restore(self):
        for result in (SimpleNamespace(returncode=1, stdout=""),
                       SimpleNamespace(returncode=0, stdout="unexpected output")):
            with patch.object(app, "run", return_value=result) as run:
                response = app.ask("备份并恢复演练")
                self.assertEqual([s["status"] for s in response["steps"]], ["error", "skipped"])
                run.assert_called_once()
        with patch.object(app, "run", side_effect=self.operation) as run:
            response = app.ask("验证备份")
            self.assertEqual(response["workflow"]["status"], "ok")
            self.assertEqual(run.call_args.args[0], ["./ops.sh", "restore"])

    def test_role_controls_and_readonly_no_execution(self):
        self.assertIn("error", app.automation_action(
            {"action":"recovery", "enabled":True}, "运维员", "member"))
        self.assertIn("error", app.automation_action(
            {"action":"preview", "q":"备份"}, "访客", "guest"))
        with patch.object(app, "run") as run:
            self.assertRaises(ValueError, app.automation_action,
                              {"action":"preview","q":"如何备份"}, "管理员", "管理员")
            run.assert_not_called()


def snapshot(web="exited", db="healthy", disk=10, memory=20, stamp=1):
    return {"time":stamp, "memory":memory, "disk":disk, "services":{"web":web,"db":db}}


class RecoveryTests(unittest.TestCase):
    def test_recovery_checks_real_exit_and_business_results(self):
        stages = {}
        def update(index, status, detail):
            stages[index] = status
        probe = Mock(side_effect=[snapshot(), snapshot(web="healthy")])
        run = Mock(side_effect=[SimpleNamespace(returncode=0), SimpleNamespace(returncode=0)])
        status, _ = recover_web(run, probe, update)
        self.assertEqual(status, "ok")
        self.assertEqual(stages, {i:"ok" for i in range(4)})
        self.assertEqual(run.call_args_list[0].args[0], ["docker","compose","start","web"])
        self.assertEqual(run.call_args_list[1].args[0], ["./check.sh"])
        run = Mock(side_effect=[SimpleNamespace(returncode=0), SimpleNamespace(returncode=1)])
        probe = Mock(side_effect=[snapshot(web="unhealthy"), snapshot(web="healthy")])
        status, _ = recover_web(run, probe, update)
        self.assertEqual(status, "error")
        self.assertEqual(stages[3], "error")
        self.assertEqual(run.call_args_list[0].args[0],
                         ["docker","compose","restart","--timeout","10","web"])

    def test_fresh_preconditions_do_not_start_unknown_or_healthy_web(self):
        run = Mock()
        update = Mock()
        for data, expected in ((snapshot(web="unknown"),"blocked"),
                               (snapshot(db="exited"),"blocked"),
                               (snapshot(disk=81),"blocked"),
                               (snapshot(web="healthy"),"skipped")):
            self.assertEqual(recover_web(run,lambda:data,update)[0],expected)
        run.assert_not_called()

    def test_supervisor_opt_in_debounce_and_single_attempt(self):
        lock = threading.Lock()
        now = [0]
        history = []
        action = Mock(return_value=("error","test failure"))
        sup = RecoverySupervisor(lock,action,history.append,clock=lambda: now[0],submit=lambda f:f())
        self.assertFalse(sup.consider(snapshot()))
        sup.configure(True)
        self.assertFalse(sup.consider(snapshot(stamp=2)))
        self.assertFalse(sup.consider(snapshot(stamp=2)))
        self.assertFalse(sup.consider(snapshot(stamp=3,db="unhealthy")))
        self.assertFalse(sup.consider(snapshot(stamp=4)))
        self.assertTrue(sup.consider(snapshot(stamp=5)))
        self.assertEqual(action.call_count,1)
        self.assertFalse(lock.locked())
        self.assertFalse(sup.consider(snapshot(stamp=6)))
        self.assertFalse(sup.consider(snapshot(web="healthy",stamp=7)))
        self.assertFalse(sup.consider(snapshot(web="healthy",stamp=8)))
        self.assertFalse(sup.consider(snapshot(stamp=9)))
        self.assertFalse(sup.consider(snapshot(stamp=10)))
        now[0]=61
        lock.acquire()
        self.assertFalse(sup.consider(snapshot(stamp=11)))
        lock.release()
        self.assertTrue(sup.consider(snapshot(stamp=12)))
        self.assertEqual(action.call_count,2)
        self.assertEqual(len(history),2)
        self.assertEqual(history[0]["status"],"error")
        sup.configure(False)
        self.assertFalse(sup.consider(snapshot(stamp=13)))


if __name__ == "__main__":
    unittest.main(verbosity=2)
