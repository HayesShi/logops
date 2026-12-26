#!/usr/bin/env bash
# One bounded PostgreSQL session. Only the line number, hour and status cross into the DB.
set -euo pipefail
export LC_ALL=C
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

usage() {
    printf '用法：./index.sh 状态码 小时|all [--json]\n'
    printf '例：./index.sh 503 12    ./index.sh 200 all\n'
    printf '对日志前 10 万行做临时索引实验，所有日期合并，结束时回滚。\n'
}
if [[ $# == 1 && $1 == --help ]]; then usage; exit 0; fi
if [[ $# != 2 && $# != 3 || $# == 3 && $3 != --json ||
      ! $1 =~ ^[1-5][0-9]{2}$ || ! $2 =~ ^(all|[01]?[0-9]|2[0-3])$ ]]; then
    usage >&2; exit 2
fi
json=false
if [[ $# == 3 ]]; then json=true; fi
log=data/logs/access.log
[[ -f $log && -r $log ]] || { echo '找不到可读的访问日志，请先初始化。' >&2; exit 1; }
# Bound even the cost of a malformed, extremely long line. The sample is about 11 MiB.
if (( $(stat -Lc %s "$log") > 134217728 )); then
    echo '演示日志不能超过 128 MiB。' >&2; exit 1
fi

input_sql() {
    cat <<'SQL'
BEGIN;
SET LOCAL statement_timeout = '12s';
SET LOCAL lock_timeout = '2s';
SET LOCAL work_mem = '8MB';
SET LOCAL maintenance_work_mem = '16MB';
CREATE TEMP TABLE log_sample (line_no int, status smallint, hh smallint) ON COMMIT DROP;
COPY log_sample FROM STDIN;
SQL
    # Match the combined-log timestamp and response fields used by analyze.sh.
    # Output integers only. Never put raw log text in the psql input stream.
    awk '
      NR>100000 {exit}
      {
        n=split($0, parts, "\"")
        split(parts[1], head, /[[:space:]]+/)
        suffix=parts[3]
        sub(/^[[:space:]]+/, "", suffix)
        split(suffix, response, /[[:space:]]+/)
        if (n<3 || head[1]=="" ||
            head[4] !~ /^\[[0-9][0-9]\/[A-Za-z][A-Za-z][A-Za-z]\/[0-9][0-9][0-9][0-9]:([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$/ ||
            head[5] !~ /^[+-][0-9][0-9][0-9][0-9]\]$/ || response[1] !~ /^[0-9][0-9][0-9]$/) next
        printf "%d\t%d\t%d\n", NR, response[1], substr(head[4],14,2)
      }' "$log" || return 1
    printf '\\.\n'
    cat conf/index-test.sql
}
if ! input_sql | docker compose exec -T db psql -XqAt -v ON_ERROR_STOP=1 \
    -U postgres -d logops -v code="$1" -v hh="$2" -v as_json="$json"; then
    echo '索引实验失败，请核对日志格式及数据库状态。' >&2
    exit 1
fi
