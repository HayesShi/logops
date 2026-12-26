#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

usage() {
    printf '用法：%s metrics | mounts | before | after\n' "${0##*/}"
    printf '  metrics  独立核对样例日志的三项指标\n  mounts   查看 Web 和数据库的挂载\n'
    printf '  before   记录重启前的文件摘要\n  after    核对重启后的文件摘要\n'
}

fail() { printf '%s\n' "$1" >&2; exit 1; }

log=data/logs/access.log
report=out/summary.csv
manifest=.logops/proof.sha256
files=("$log" out/report.md "$report")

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
        sha256sum "${files[@]}" > "$temporary"
        mv -fT -- "$temporary" "$manifest"
        printf '已记录重启前的 SHA-256 摘要：%s\n' "$manifest"
        cat "$manifest"
        ;;
    after)
        [[ ! -L .logops && ! -L $manifest && -f $manifest ]] || fail '请先执行 ./proof.sh before。'
        cmp -s <(printf '%s\n' "${files[@]}") <(cut -c 67- "$manifest") || fail '摘要清单不完整，请重新记录。'
        sha256sum --check --strict "$manifest" || fail '校验失败，请查看上方文件名。'
        printf '校验通过，日志、Markdown 报告和 CSV 摘要均与重启前一致。\n'
        ;;
esac
