"""Validate graph editing and read-only database query boundaries."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import assistant as app
from workflows import validate_graph
from database import read_rows, backup_inventory


def graph():
    return {"nodes":[
        {"id":"c","action":"check","label":"检查主机","x":20,"y":50},
        {"id":"r","action":"restore","label":"核验恢复","x":450,"y":50},
        {"id":"b","action":"backup","label":"我的备份 Worker","x":235,"y":50}
    ],"edges":[{"from":"c","to":"b"}]}


class GraphTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.path=app.state_path;self.state=app.state;self.active=app.active_workflow
        app.state_path=Path(self.temp.name)/"station.json"
        app.state={"limits":app.limits.copy(),"alerts":[],"audit":[],"workflows":[],"recoveries":[],"workers":{},"flows":{}}
        app.pending_plans.clear()
        app.steps.clear()
        app.active_workflow=None

    def tearDown(self):
        app.state_path=self.path;app.state=self.state;app.active_workflow=self.active
        app.steps.clear();app.pending_plans.clear()
        self.temp.cleanup()

    def test_index_validation_and_roles(self):
        request = dict(action="index-test", code=503, hour=12)
        with patch.object(app, "run") as runner:
            for role in ["访客", "运维员"]:
                self.assertIn("error", app.automation_action(request, role, "tester"))
            for changes in [{"code": True}, {"code": 99}, {"code": "503"}, {"hour": -1},
                            {"hour": 24}, {"hour": False}, {"sql": "SELECT 1"}, {"code": 600}]:
                with self.assertRaises(ValueError):
                    app.automation_action({**request, **changes}, app.DEMO_ROLE, "tester")
            with app.lock:
                self.assertIn("error", app.automation_action(request, app.DEMO_ROLE, "tester"))
            runner.assert_not_called()

    def test_index_command_and_failure(self):
        request = dict(action="index-test", code=200, hour=None)
        with patch.object(app, "run") as runner:
            runner.return_value = SimpleNamespace(returncode=0, stdout='{"same_rows":true}')
            result = app.automation_action(request, app.DEMO_ROLE, "tester")
            self.assertTrue(result["same_rows"])
            runner.assert_called_once_with(["./index.sh","200","all","--json"], 30)
            runner.return_value = SimpleNamespace(returncode=0, stdout='not a result')
            self.assertIn("error", app.automation_action(request, "管理员", "tester"))
            self.assertFalse(app.lock.locked())

    def test_automatic_edges_and_custom_labels(self):
        result=validate_graph(graph(),app.TASKS)
        self.assertEqual(result["actions"],["check","backup","restore"])
        self.assertIn({"from":"b","to":"r"},result["graph"]["edges"])
        invalid=graph()
        invalid["edges"].append({"from":"r","to":"b"})
        with self.assertRaises(ValueError):validate_graph(invalid,app.TASKS)
        invalid=graph();invalid["nodes"][0]["action"]="shell arbitrary"
        with self.assertRaises(ValueError):validate_graph(invalid,app.TASKS)

    def test_custom_worker_save_flow_and_run(self):
        result=app.automation_action({"action":"save-worker","name":"我的备份 Worker","worker_action":"backup"},"管理员","管理员")
        self.assertEqual(result["workers"]["我的备份 Worker"]["action"],"backup")
        result=app.automation_action({"action":"save-flow","name":"灾备验证","graph":graph()},"管理员","管理员")
        self.assertIn("灾备验证",result["flows"])
        result=app.automation_action({"action":"graph-preview","graph":graph()},"管理员","管理员")
        self.assertEqual([step["title"] for step in result["steps"]],["检查主机","我的备份 Worker","核验恢复"])
        commands=[]
        def run(command,timeout=210):
            commands.append(command)
            out="全库备份 .logops/backups/2026-12-24.Abc12345/full.dump" if command==["./ops.sh","backup"] else "PASS"
            return SimpleNamespace(returncode=0,stdout=out)
        with patch.object(app,"run",side_effect=run):
            result=app.automation_action({"action":"execute","token":result["token"]},"管理员","管理员")
        self.assertEqual(result["workflow"]["status"],"ok")
        self.assertEqual(commands[-1],["./ops.sh","restore","2026-12-24.Abc12345"])
        self.assertEqual(result["workflow"]["steps"][1]["node_id"],"b")
        self.assertIn("graph",result["workflow"])
        self.assertIn("error",app.automation_action({"action":"save-worker","name":"guest","worker_action":"backup"},"访客","guest"))


class DatabaseTests(unittest.TestCase):
    def test_parameterized_readonly_rows(self):
        queries=[]
        def fake(sql,variables):
            queries.append((sql,variables));return {"total":1,"rows":[{"n":100000}]}
        result=read_rows(fake,"2026-12-24","total_requests","2")
        self.assertEqual(result["page_size"],25)
        self.assertEqual(queries[0][1],{"day":"2026-12-24","metric":"total_requests","offset":"25"})
        for date,metric,page in (("2026-13-01","x","1"),("","';DROP TABLE metrics;--","1"),("","","0")):
            with self.assertRaises(ValueError):read_rows(fake,date,metric,page)
        with patch.object(app,"run",return_value=SimpleNamespace(returncode=0,stdout='{"test":true}')) as run:
            self.assertTrue(app.database_query("SELECT json_build_object('test',true);",{"metric":"total_requests"})["test"])
            args=run.call_args
            self.assertIn("metric=total_requests",args.args[0])
            self.assertIn("BEGIN READ ONLY;",args.kwargs["input_text"])
            self.assertIn("\nSET LOCAL",args.kwargs["input_text"])

    def test_backup_inventory(self):
        with tempfile.TemporaryDirectory() as path:
            root=Path(path)
            backup=root/".logops/backups/2026-12-24.Abc12345"
            backup.mkdir(parents=True)
            (backup/"full.dump").write_bytes(b"fixture")
            (root/".logops/restore.log").write_text("2026-12-24T12:00:00+08:00 2026-12-24.Abc12345 rows=25061 sha256=example PASS\n")
            record=backup_inventory(root)[0]
            self.assertEqual(record["rows"],25061)
            self.assertEqual(record["result"],"PASS")
            self.assertEqual(record["bytes"],7)


if __name__=="__main__":
    unittest.main(verbosity=2)
