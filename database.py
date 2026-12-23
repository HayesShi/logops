"""Read-only PostgreSQL metadata and bounded row queries for the local console."""
import datetime
import re
from automation import BACKUP_ID


OVERVIEW = """
SELECT json_build_object(
  'database', current_database(),
  'version', current_setting('server_version'),
  'database_bytes', pg_database_size(current_database()),
  'table_bytes', pg_total_relation_size('public.metrics'),
  'total_rows', (SELECT count(*) FROM public.metrics),
  'latest_day', (SELECT max(day) FROM public.metrics),
  'days', COALESCE((SELECT json_agg(d ORDER BY d.day DESC) FROM
     (SELECT day, count(*) AS rows FROM public.metrics GROUP BY day ORDER BY day DESC LIMIT 90) d), '[]'::json),
  'metrics', COALESCE((SELECT json_agg(m ORDER BY m.metric) FROM
     (SELECT metric, count(*) AS rows FROM public.metrics GROUP BY metric ORDER BY metric LIMIT 100) m), '[]'::json),
  'columns', COALESCE((SELECT json_agg(c ORDER BY c.ordinal_position) FROM
     (SELECT ordinal_position, column_name, data_type, is_nullable
        FROM information_schema.columns WHERE table_schema='public' AND table_name='metrics') c), '[]'::json)
);
"""

ROWS = """
WITH filtered AS (
  SELECT day, metric, key, n, ip, method, url, status
    FROM public.metrics
   WHERE (NULLIF(:'day','') IS NULL OR day=NULLIF(:'day','')::date)
     AND (NULLIF(:'metric','') IS NULL OR metric=:'metric')
), result AS (
  SELECT * FROM filtered
   ORDER BY day DESC, CASE WHEN metric='error_5xx' THEN 1 ELSE 0 END, metric, key, n, ip, method, url, status
   LIMIT 25 OFFSET :offset
)
SELECT json_build_object(
  'total', (SELECT count(*) FROM filtered),
  'rows', COALESCE((SELECT json_agg(result) FROM result), '[]'::json)
);
"""


def read_overview(query):
    return query(OVERVIEW, {})


def read_rows(query, day="", metric="", page="1"):
    if day:
        try:
            if datetime.date.fromisoformat(day).isoformat() != day:
                raise ValueError()
        except (TypeError, ValueError):
            raise ValueError("日期无效") from None
    if not isinstance(metric, str) or (metric and not re.fullmatch(r"[a-zA-Z0-9_]{1,40}", metric)):
        raise ValueError("指标名称无效")
    try:
        page = int(page)
    except (ValueError, TypeError):
        raise ValueError("页码无效") from None
    if not 1 <= page <= 1000000:
        raise ValueError("页码超出范围")
    result = query(ROWS, {"day": day, "metric": metric, "offset": str((page - 1) * 25)})
    result.update(page=page, page_size=25, day=day, metric=metric)
    return result



def backup_inventory(root):
    base = root / ".logops"
    restored = {}
    log = base / "restore.log"
    try:
        with log.open("rb") as stream:
            stream.seek(max(0, log.stat().st_size - 32768))
            lines = stream.read().decode("utf8", "replace").splitlines()
        for line in lines:
            fields = line.split()
            if len(fields) == 5 and fields[-1] == "PASS" and BACKUP_ID.fullmatch(fields[1]):
                matched = re.fullmatch(r"rows=(\d+)", fields[2])
                if matched:
                    restored[fields[1]] = {"restored_at": fields[0], "rows": int(matched[1]), "result": "PASS"}
    except OSError:
        pass
    entries = []
    for directory in sorted((base / "backups").glob("*"), reverse=True):
        if not BACKUP_ID.fullmatch(directory.name) or directory.is_symlink() or not directory.is_dir():
            continue
        dump = directory / "full.dump"
        if not dump.is_file() or dump.is_symlink():
            continue
        try:
            entries.append({"id": directory.name, "bytes": dump.stat().st_size,
                            **restored.get(directory.name, {"result": "待验证"})})
        except OSError:
            continue
        if len(entries) == 30:
            break
    return entries
