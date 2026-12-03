#!/usr/bin/env bash
set -euo pipefail

usage() { printf '用法：%s [--lines 行数] [--out 日志路径]\n' "$0"; }

project_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
lines=100000
output="$project_dir/data/logs/access.log"

while (( $# > 0 )); do
    case $1 in
        --help) usage; exit 0 ;;
        --lines|--out)
            if [[ $# -lt 2 || -z $2 || $2 == --* ]]; then usage >&2; exit 2; fi
            case $1 in
                --lines) lines=$2 ;;
                --out) output=$2 ;;
            esac
            shift 2
            ;;
        *) usage >&2; exit 2 ;;
    esac
done

if [[ ! $lines =~ ^[1-9][0-9]{0,7}$ ]]; then
    printf '行数应为 1 至 99999999 的正整数。\n' >&2
    usage >&2
    exit 2
fi

if [[ -f $output ]]; then
    printf '日志已存在，跳过：%s\n' "$output"
    exit 0
fi

trap 'printf "样例日志生成失败（第 %s 行）\n" "$LINENO" >&2' ERR
mkdir -p -- "$(dirname -- "$output")"
temporary=$(mktemp -- "$output.tmp.XXXXXX")
trap 'rm -f -- "$temporary"' EXIT

# 固定 URL、状态码和小时分布，便于重复生成并手工抽查。
LC_ALL=C awk -v count="$lines" 'BEGIN {
    split("/ / /api/items /guide /api/items /assets/logo.svg / /api/items /signin / /api/items /guide", urls)
    split("200 200 200 200 503 304 200 502 404 200 500 200", codes)
    for (i = 0; i < count; i++) {
        slot = i % 12 + 1
        day = int(i / 86400) % 30 + 1
        hour = (int(i / 12) + (slot - 1) % 4) % 24
        minute = int(i / 60) % 60
        printf "192.0.2.%d - - [%02d/Nov/2026:%02d:%02d:%02d +0800] \"GET %s HTTP/1.1\" %d 120 \"-\" \"LogopsSample/1.0\"\n", i % 48 + 1, day, hour, minute, i % 60, urls[slot], codes[slot]
    }
}' > "$temporary"

if ln -T -- "$temporary" "$output" 2>/dev/null; then
    printf '已生成 %s 行样例日志：%s\n' "$lines" "$output"
elif [[ -f $output ]]; then
    printf '日志已存在，跳过：%s\n' "$output"
else
    printf '无法写入日志：%s\n' "$output" >&2
    exit 1
fi
