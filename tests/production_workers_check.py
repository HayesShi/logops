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
