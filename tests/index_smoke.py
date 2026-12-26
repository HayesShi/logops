"""Optional end-to-end check against a running Compose project with the default sample."""
import json
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import assistant as app


def main():
    role = app.DEMO_ROLE
    before = app.database_query("SELECT json_build_object('rows', count(*)) FROM public.metrics;", {})
    for code, hour, expected in [(503, 12, 700), (200, None, 58335), (599, 0, 0), (404, 9, 597)]:
        data = app.automation_action(dict(action="index-test", code=code, hour=hour), role, role)
        assert data["total"] == 100000 and data["same_rows"] and data["index_bytes"] > 0
        assert data["code"] == code and data["hh"] == hour
        assert [r["stage"] for r in data["runs"]] == [0, 1]
        for row in data["runs"]:
            assert row["hits"] == expected
            assert len(row["times"]) == 3 and statistics.median(row["times"]) == row["ms"]
            plan = row["raw"]["Plan"]
            assert row["blocks"] == plan["Local Hit Blocks"] + plan["Local Read Blocks"]
            assert row["scan"] == plan["Node Type"]
        print(code, hour, expected, [(r["scan"],r["blocks"],r["ms"]) for r in data["runs"]])
    after = app.database_query("SELECT json_build_object('rows', count(*)) FROM public.metrics;", {})
    assert before == after
    print("No change to metrics row count", json.dumps(after))


if __name__ == "__main__":
    main()
