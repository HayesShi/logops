"""Unit tests for strict arguments, ownership and the operations lock."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import assistant as app


class LabTests(unittest.TestCase):
    def setUp(self):
        self.payload = dict(action="lab-run", name="docker", option="long")
        self.status = dict(action="lab-status")
        self.owner = (app.DEMO_ROLE, "test")
        self.lab = app.Experiments(app.ROOT, app.lock)

    def test_access(self):
        with patch.object(app, "audit"), patch.object(app.experiments, "handle") as handle:
            for role in ("访客", "运维员"):
                for query in [self.payload, self.status]:
                    self.assertIn("error",app.automation_action(query,role,"test"))
            handle.assert_not_called()

    def test_arguments(self):
        for change in [{"name":"other"}, {"name":[]}, {"cmd":"id"}, {"option":1},
                       {"option":"20000"}, {"option":"--help"}, {"name":"shell","option":"long"}]:
            with self.assertRaises(ValueError):
                self.lab.handle({**self.payload,**change}, self.owner)
        with app.lock:
            self.assertIn("error", self.lab.handle(self.payload,self.owner))

    def test_progress_is_private_and_copied(self):
        with patch("experiments.threading.Thread") as thread:
            with patch("experiments.subprocess.Popen") as proc:
                proc.return_value.__enter__.return_value.stdout = ['{"event":"cleaned"}']
                proc.return_value.__enter__.return_value.wait.return_value = 0
                initial = self.lab.handle(self.payload, self.owner)
                self.assertTrue(app.lock.locked())
                self.assertIsNone(self.lab.handle(self.status, ("管理员","other"))["lab"])
                self.assertIn("error", self.lab.handle(self.payload, self.owner))
                thread.call_args.kwargs["target"](*thread.call_args.kwargs["args"])
                self.assertFalse(app.lock.locked())
                self.assertEqual(initial["lab"]["events"], [])
                self.assertEqual(self.lab.handle(self.status,self.owner)["lab"]["status"], "done")
                self.assertEqual(proc.call_args.args[0][-4:],["./lab.sh","docker","long","--json"])

    def test_lost_subprocess_does_not_leave_lock(self):
        job = {"name":"shell","option":"10000","events":[]}
        with patch("experiments.subprocess.Popen", side_effect=OSError):
            app.lock.acquire()
            self.lab._measure(job)
        self.assertEqual(job["status"],"error")
        self.assertFalse(app.lock.locked())


if __name__ == "__main__":
    unittest.main()
