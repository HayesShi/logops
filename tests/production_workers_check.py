"""Read-only worker evidence, argument preservation and release gate behavior."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import assistant as app
import worker_catalog as wc
import goal_agent as agent
from automation import build_plan


class WorkerTests(unittest.TestCase):
    def setUp(self):
        mock = patch.multiple(app, steps=[], active_workflow=None, samples=[], pending_plans={},
                              state={"workflows": [], "alerts": [], "audit": []},
                              key="", save=lambda: None, audit=lambda *args: None)
        mock.start()
        self.addCleanup(mock.stop)

    def run_graph(self, names, args=None):
        graph = app.linear_graph(names, app.DEMO_TASKS)
        graph["nodes"][0]["args"] = args or {}
        role = app.DEMO_ROLE
        preview = app.automation_action(dict(action="graph-preview", graph=graph), role, role)
        result = app.automation_action(dict(action="execute", token=preview["token"]), role, role)
        return preview, result

    def test_branch_skips_descendants_but_keeps_an_independent_probe(self):
        role = app.DEMO_ROLE
        graph = app.linear_graph(["probe", "containers", "backup", "probe"], app.DEMO_TASKS)
        graph["edges"].pop()
        graph["edges"][0]["when"] = "down"
        graph["nodes"][-1]["args"] = {"page": "csv"}
        with patch.object(agent, "probe", return_value={"http": 200}) as probe, \
                patch.object(app, "run", side_effect=AssertionError("unexpected write")):
            preview = app.automation_action(dict(action="graph-preview", graph=graph), role, role)
            self.assertIn("非 200", preview["steps"][2]["condition"])
            res = app.automation_action(dict(action="execute", token=preview["token"]), role, role)
        self.assertEqual([s["status"] for s in res["steps"]], ["ok","ok","skipped","skipped"])
        self.assertEqual([call.args[1] for call in probe.call_args_list][-1], "csv")
        self.assertEqual(probe.call_count, 2)
        self.assertIn("跳过 2 步", res["message"])

    def test_branch_uses_results_and_handles_a_join(self):
        role = app.DEMO_ROLE
        graph = app.linear_graph(["probe", "probe", "probe"], app.DEMO_TASKS)
        graph["edges"] = [{"from": "n1", "to": "n3", "when": "down"},
                          {"from": "n2", "to": "n3", "when": "up"}]
        for first, expected in [(503, "ok"), (200, "skipped")]:
            with patch.object(agent, "probe", side_effect=[{"http": first}, {"http": 200}, {"http": 200}]):
                plan = app.automation_action(dict(action="graph-preview", graph=graph), role, role)
                res = app.automation_action(dict(action="execute", token=plan["token"]), role, role)
                self.assertEqual(res["steps"][-1]["status"], expected)

    def test_invalid_condition_or_duplicate_write_rejected(self):
        graph = app.linear_graph(["probe","backup"], app.DEMO_TASKS)
        graph["edges"][0]["when"] = "missing"
        with self.assertRaises(ValueError):
            app.validate_graph(graph, app.DEMO_TASKS)
        with self.assertRaises(ValueError):
            app.validate_graph(app.linear_graph(["backup", "backup"], app.DEMO_TASKS), app.DEMO_TASKS)

    def test_short_schedule_stops_after_two_rounds(self):
        role = app.DEMO_ROLE
        args = dict(action="schedule", delay=0, interval=5, health=True)
        with patch.object(app, "scheduled_job", None), patch.object(app.threading, "Timer") as timer, \
                patch.object(app, "workflow_result", return_value={"workflow":{"id":"one"}}) as run:
            for bad in [0, 11, 101, True, "two"]:
                with self.assertRaises(ValueError):
                    app.schedule_action(dict(args,limit=bad), role, role, app.DEMO_TASKS)
            app.schedule_action(dict(args, limit=2), role, role, app.DEMO_TASKS)
            job = app.scheduled_job
            app.fire_schedule(job)
            self.assertEqual(job["view"]["status"], "pending")
            app.fire_schedule(job)
            app.fire_schedule(job)
            self.assertEqual(job["view"]["status"], "finished")
            self.assertEqual(job["view"]["attempts"], 2)
            self.assertEqual(timer.call_count, 2)
            self.assertEqual(run.call_count, 2)

    def test_shared_catalog(self):
        self.assertTrue(wc.READERS.keys() <= agent.TOOLS.keys() & app.DEMO_TASKS.keys())
        self.assertFalse(set(app.DEMO_TASKS) & {"restart", "deploy", "repair", "rotate", "sync"})
        self.assertEqual(app.automation_view("访客")["catalog"], [])
        for name, (_, _, choices) in wc.OPTIONS.items():
            for choice in choices:
                key = wc.OPTIONS[name][0]
                self.assertEqual(wc.arguments(name, {key:choice}), {key:choice})

    def test_manual_probe_parameter(self):
        with patch.object(agent, "probe", return_value={"http": 200}) as probe:
            preview, result = self.run_graph(["probe"], {"page":"health"})
            probe.assert_called_once_with(app.ROOT, "health")
            self.assertIn("健康接口", preview["steps"][0]["effect"])
            self.assertEqual(result["steps"][0]["args"], {"page":"health"})

    def test_reject_targets_and_arbitrary_args(self):
        for action, args in [("probe", {"page":"https://example.com"}), ("trend", {"seconds":-1}),
                             ("slo", {"limit":True}), ("latency", {"page":[]}), ("locks", {"sql":"SELECT 1"}),
                             ("capacity", {"path":"/"})]:
            with self.assertRaises(ValueError):
                self.run_graph([action], args)
            with self.assertRaises(ValueError):
                agent.decision({"content":json.dumps(dict(tool=action, args=args, why="查看"))})

    def test_gate_stops_downstream_backup(self):
        with patch.object(agent,"probe", side_effect=lambda root,page: {"http":503 if page=="csv" else 200}), \
                patch.object(app, "run", side_effect=AssertionError("unexpected write")):
            _, res = self.run_graph(["acceptance", "backup"])
            self.assertEqual([s["status"] for s in res["steps"]], ["error","skipped"])
            self.assertEqual(res["steps"][0]["evidence"]["CSV"],503)

    def test_samples_have_non_overlapping_windows(self):
        with patch.object(wc.time, "time", return_value=1000):
            _, res = self.run_graph(["slo"])
            self.assertEqual(res["steps"][0]["evidence"]["采样结果"],"没有请求")
            app.samples[:] = [(880,15,3),(940,90,2),(941,71,1),(1000,29,0)]
            _, res = self.run_graph(["trend"], {"seconds":60})
            data = res["steps"][0]["evidence"]
            self.assertEqual(data["上一时段"]["请求"],90)
            self.assertEqual(data["最近时段"]["请求"],100)
            self.assertEqual(data["最近时段"]["5xx 占比（%）"],1)
            self.assertIn("提示",data)
            _, res = self.run_graph(["slo"], {"limit":0.1})
            self.assertEqual(res["steps"][0]["evidence"]["采样结果"],"超过上限")

    def test_no_write_for_inspection(self):
        for question, expected in [("检查备份清单","backups"), ("比较归档","history"),
                                   ("报表与数据库对账","reconcile"), ("只看锁等待","locks")]:
            self.assertEqual(build_plan(question,app.TASKS)["actions"], [expected])

    def test_same_total_different_status_codes(self):
        with patch.object(app, "database_query", return_value={"total":10,"day":"2026-01-01","codes":{"500":10}}), \
                patch.object(app, "summary", return_value={"total_requests":10,"status_code":{"200":10}}):
            _, result = self.run_graph(["reconcile"])
            self.assertEqual(result["steps"][0]["evidence"]["总量与状态码分布"],"不一致")

    def test_agent_follows_observation(self):
        def choose(secret, messages):
            if len(messages) == 2:
                choice = dict(tool="latency",args={"page":"health"},why="看响应时间")
            elif "成功次数" in messages[-1]["content"] and '"成功次数":0' in messages[-1]["content"]:
                choice = dict(tool="locks",args={},why="检查锁等待")
            else:
                choice = {"answer":"已检查"}
            return {"content":json.dumps(choice)}
        for status, actions in [(200,["latency"]), (503,["latency","locks"])]:
            app.steps.clear()
            with patch.object(app,"chat",choose), patch.object(agent,"probe",return_value=dict(http=status,ms=5)), \
                    patch.object(app,"database_query",return_value={"被阻塞会话":0}):
                self.assertEqual(agent.Goal(app, {"goal":"检查网页，打不开再检查锁等待"},set()).solve()[0],"ok")
                self.assertEqual([s["action"] for s in app.steps], actions)


if __name__ == "__main__":
    unittest.main()
