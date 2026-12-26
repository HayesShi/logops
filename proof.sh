#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

usage() {
    printf '用法：%s metrics | challenge 状态码 [小时] | mounts | before | after\n' "${0##*/}"
    printf '  metrics  独立核对样例日志的三项指标\n  challenge  在临时样例追加一次请求，核对六项变化\n  mounts   查看 Web 和数据库的挂载\n'
    printf '  before   记录重启前的文件和指标表摘要\n  after    核对重启后的文件和指标表摘要\n'
}

fail() { printf '%s\n' "$1" >&2; exit 1; }

log=data/logs/access.log
report=out/summary.csv
manifest=.logops/proof.sha256
files=("$log" out/report.md "$report" out/index.html)

# Stable row order avoids treating a change in physical storage order as a data change.
db_rows() {
    docker compose exec -T db psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d logops \
        -c 'COPY (SELECT * FROM public.metrics ORDER BY 1,2,3,4,5,6,7,8) TO STDOUT WITH CSV'
}

challenge() (
    local code=$1 hour=${2:-9} tmp
    [[ $code =~ ^[1-5][0-9]{2}$ && $hour =~ ^([01]?[0-9]|2[0-3])$ ]] || { usage >&2; exit 2; }
    printf -v hour '%02d' "$((10#$hour))"
    tmp=$(mktemp -d)
    trap 'rm -rf -- "$tmp"' EXIT
    trap 'printf "现场核对失败，请检查输入和分析器。\\n" >&2' ERR
    ./sample.sh --lines 12 --out "$tmp/test.log" >/dev/null
    ./analyze.sh --log "$tmp/test.log" --top 10 --out "$tmp/before" >/dev/null
    printf '198.51.100.8 - - [01/Nov/2026:%s:15:00 +0800] "GET /guide HTTP/1.1" %s 120 "-" "Challenge"\n' \
        "$hour" "$code" >> "$tmp/test.log"
    printf '临时样例新增一行，原日志和在线报表保持原样。\n'
    tail -n 1 "$tmp/test.log"
    ./analyze.sh --log "$tmp/test.log" --top 10 --out "$tmp/after" >/dev/null
    awk -F, -v code="$code" -v hour="$hour:00" '
        FNR==1 {i++}
        {gsub(/"/, "", $2)}
        $1=="total_requests" {t[i]=$3}
        $1=="unique_ips" {u[i]=$3}
        $1=="top_url" && $2=="/guide" {p[i]=$3}
        $1=="status_code" && $2==code {s[i]=$3}
        $1=="hourly_requests" && $2==hour {h[i]=$3}
        $1=="error_5xx" {e[i]++}
        function compare(label,a,b,expected,    ok) {
            ok=(b-a==expected)
            printf "%s  %d → %d  预期 +%d  %s\n", label, a,b,expected,ok?"匹配":"不匹配"
            if (!ok) failed=1
        }
        END {
            compare("请求总数",t[1],t[2],1)
            compare("独立 IP",u[1],u[2],1)
            compare("热门页面 /guide",p[1],p[2],1)
            compare("状态码 " code,s[1],s[2],1)
            compare("时段 " hour,h[1],h[2],1)
            compare("5xx 明细",e[1],e[2],code ~ /^5/ ? 1 : 0)
            exit failed
        }
    ' "$tmp/before/summary.csv" "$tmp/after/summary.csv"
)

metrics() {
    printf '按 sample.sh 样例日志格式核对 %s 与 %s\n' "$log" "$report"
    local total ips errors
    total=$(wc -l < "$log")
    ips=$(cut -d' ' -f1 "$log" | sort -u | wc -l)
    errors=$(awk '$9 ~ /^5[0-9][0-9]$/ {n++} END {print n+0}' "$log")
    awk -F, -v total="$total" -v ips="$ips" -v errors="$errors" '
        function compare(name, actual, reported,    ok) {
            ok = reported ~ /^[0-9]+$/ && actual == reported
            printf "%s  日志 %s  报表 %s  %s\n", name, actual, reported, (ok ? "匹配" : "不匹配")
            if (!ok) failed = 1
        }
        $1 == "total_requests" { requests = $3 }
        $1 == "unique_ips"     { unique = $3 }
        $1 == "error_5xx"      { details++ }
        END {
            compare("请求总数", total, requests)
            compare("独立 IP ", ips, unique)
            compare("5xx 错误", errors, details+0)
            exit failed
        }
    ' "$report"
}

mounts() {
    local service id
    for service in web db; do
        id=$(docker compose ps --all --quiet "$service")
        [[ -n $id ]] || fail "找不到 $service 容器，请先部署。"
        printf '%s\n' "$service"
        docker inspect --type container --format \
            '{{range .Mounts}}{{.Type}}  {{.Source}} → {{.Destination}}  {{if .RW}}读写{{else}}只读{{end}}{{println}}{{end}}' "$id"
    done
}

if [[ ${1-} == challenge && ( $# == 2 || $# == 3 ) ]]; then
    shift
    challenge "$@"
    exit 0
fi
[[ $# == 1 ]] || { usage >&2; exit 2; }
case $1 in
    --help) usage; exit 0 ;;
    mounts) mounts; exit 0 ;;
    metrics|before|after) ;;
    *) usage >&2; exit 2 ;;
esac

# 与 analyze.sh 的输出锁配合，避免读到两次发布的不同版本。
[[ -d out ]] || fail '请先生成报告。'
exec 9<out
flock -s 9
case $1 in
    metrics) metrics ;;
    before)
        [[ ! -L .logops ]] || fail '.logops 不能是符号链接。'
        mkdir -p .logops
        temporary=$(mktemp .logops/proof.XXXXXXXX)
        trap 'rm -f -- "$temporary"' EXIT
        # "-" is the CSV stream returned by PostgreSQL, not a fifth disk file.
        db_rows | sha256sum "${files[@]}" - > "$temporary" || fail '数据库或文件读取失败，未更新基准。'
        mv -fT -- "$temporary" "$manifest"
        printf '已记录重启前的 SHA-256 摘要：%s\n' "$manifest"
        sed 's/  -$/  PostgreSQL metrics/' "$manifest"
        ;;
    after)
        [[ ! -L .logops && ! -L $manifest && -f $manifest ]] || fail '请先执行 ./proof.sh before。'
        cmp -s <(printf '%s\n' "${files[@]}" -) <(cut -c 67- "$manifest") || fail '摘要清单不完整，请重新记录。'
        db_rows | sha256sum --check --strict "$manifest" | sed 's/^-:/PostgreSQL metrics:/' ||
            fail '校验失败，请核对文件、数据库和重启期间的写入。'
        printf '校验通过，日志、三份报表和数据库指标表均与重启前一致。\n'
        ;;
esac
