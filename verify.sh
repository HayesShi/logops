#!/usr/bin/env bash
set -euo pipefail
usage(){ echo "用法：$0 [--help]  在临时目录核对分析器，不改动现有服务或数据"; }
case "$#:${1-}" in
    0:) ;;
    1:--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
esac
cd -- "$(dirname -- "$0")"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
trap 'printf "核验失败：第 %s 行\n" "$LINENO" >&2' ERR
for f in ./*.sh; do "$f" --help >/dev/null; done
rc=0
./analyze.sh --log 2>"$tmp/usage" || rc=$?
[[ $rc == 2 ]]
grep -q 用法 "$tmp/usage"
./sample.sh --out "$tmp/access.log" --lines 100000
./analyze.sh --log "$tmp/access.log" --top 10 --out "$tmp/report"
csv=$tmp/report/summary.csv
expected=$(wc -l < "$tmp/access.log")
ips=$(cut -d' ' -f1 "$tmp/access.log" | LC_ALL=C sort -u | wc -l)
errors=$(grep -cE '" 5[0-9]{2} ' "$tmp/access.log")
awk -F, -v t="$expected" -v u="$ips" -v e="$errors" '
 $1=="total_requests" {requests=$3}
 $1=="unique_ips" {ips=$3}
 $1=="hourly_requests" {hours+=$3; h++}
 $1=="status_code" {statuses+=$3}
 $1=="error_5xx" {errors++}
 $1=="top_url" {urls++}
 END {exit !(requests==t && ips==u && errors==e && h==24 && hours==t && statuses==t && urls==5)}
' "$csv"
# 独立拆分时间戳，逐组核对 288 根柱子和两类错误计数。
awk '
  {split($4,t,":"); i=t[2]*12+int(t[3]/5); total[i]++; if($9~/^4/) c[i]++; if($9~/^5/) e[i]++}
  END {for(i=0;i<288;i++)printf "%d,%d,%d%s",total[i],c[i],e[i],i==287?"\n":";"}
' "$tmp/access.log" > "$tmp/expected"
sed -n 's/^<main .*data-bins="\([^"]*\)".*/\1/p' "$tmp/report/index.html" > "$tmp/bins"
cmp "$tmp/expected" "$tmp/bins"
printf '实测请求 %s，独立 IP %s，5xx %s。三项独立核对一致。\n' "$expected" "$ips" "$errors"
gzip -c "$tmp/access.log" > "$tmp/access.log.gz"
./analyze.sh --log "$tmp/access.log.gz" --top 10 --out "$tmp/gzip"
for f in index.html summary.csv report.md; do cmp "$tmp/report/$f" "$tmp/gzip/$f"; done
head -c 24 "$tmp/access.log.gz" > "$tmp/corrupt.gz"
if ./analyze.sh --log "$tmp/corrupt.gz" --top 10 --out "$tmp/gzip" 2>"$tmp/error"; then exit 1; fi
for f in index.html summary.csv report.md; do cmp "$tmp/report/$f" "$tmp/gzip/$f"; done
printf 'bad record\n' > "$tmp/invalid"
./analyze.sh --log "$tmp/invalid" --top 1 --out "$tmp/bad"
grep -q '^invalid_lines,"all",1,' "$tmp/bad/summary.csv"
: > "$tmp/empty"
./analyze.sh --log "$tmp/empty" --top 1 --out "$tmp/empty-out"
grep -q '^total_requests,"all",0,' "$tmp/empty-out/summary.csv"
echo 'PASS 参数、指标、288 个五分钟时段、压缩输入、损坏文件保护、异常行和空日志'
