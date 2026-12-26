#!/usr/bin/env bash
set -euo pipefail

usage() {
    printf '用法：%s --log 文件或.gz --top 正整数 --out 目录\n' "${0##*/}"
    printf '      %s --sample  使用课程样例日志，生成前 10 名和报告\n' "${0##*/}"
}

usage_error() {
    printf '参数错误：%s\n' "$1" >&2
    usage >&2
    exit 2
}

fail() {
    printf '分析失败：%s\n' "$1" >&2
    exit 1
}

log_file=''
top=''
output=''
if [[ $# == 1 && $1 == --sample ]]; then
    cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
    set -- --log data/logs/access.log --top 10 --out out
fi
while (($#)); do
    case "$1" in
        --help|-h) usage; exit 0 ;;
        --log|--top|--out)
            [[ $# -ge 2 && -n $2 && $2 != --* ]] || usage_error "$1 缺少值"
            case "$1" in
                --log) log_file=$2 ;;
                --top) top=$2 ;;
                --out) output=$2 ;;
            esac
            shift 2
            ;;
        *) usage_error "未知参数 $1" ;;
    esac
done
[[ -n $log_file && -n $output && -n $top ]] || usage_error '需要 --log、--top 和 --out'
[[ $top =~ ^0*[1-9][0-9]*$ ]] || usage_error '--top 必须为正整数'
[[ -f $log_file && -r $log_file ]] || fail "无法读取日志 $log_file"

mkdir -p -- "$output"
exec 9<"$output"
flock 9 || fail "无法锁定输出目录 $output"
for name in index.html report.md summary.csv; do
    [[ ! -d "$output/$name" ]] || fail "$output/$name 是目录"
    [[ ! $log_file -ef "$output/$name" ]] || fail '输入日志和输出文件相同'
done

work=$(mktemp -d -- "$output/.analyze.XXXXXXXX")
cleanup() {
    rm -f -- "$work/range" "$work/client" "$work/app" "$work/style" "$work/stats" "$work/urls" "$work/top" "$work/errors" "$work/report.md" "$work/summary.csv" "$work/index.html"
    rmdir -- "$work"
}
trap cleanup EXIT
trap 'fail "处理过程中出错（第 $LINENO 行）"' ERR
export LC_ALL=C

# Nginx combined 格式采用默认日志转义，字段中的双引号记录为 \x22。
read_log() {
    if [[ $log_file == *.gz ]]; then gzip -dc -- "$log_file"
    else cat -- "$log_file"; fi
}
read_log | ANALYZE_STAGE=$work awk '
    BEGIN {
        OFS = "\t"
        urls_file = ENVIRON["ANALYZE_STAGE"] "/urls"
        error_file = ENVIRON["ANALYZE_STAGE"] "/errors"
        printf "%s", "" > urls_file
        print "error_5xx" > error_file
        client_file = ENVIRON["ANALYZE_STAGE"] "/client"
        printf "%s", "" > client_file
    }
    {
        pieces = split($0, quoted, "\"")
        split(quoted[1], header, /[[:space:]]+/)
        suffix = quoted[3]
        sub(/^[[:space:]]+/, "", suffix)
        split(suffix, response, /[[:space:]]+/)
        stamp = header[4]
        status = response[1]
        if (pieces < 3 || header[1] == "" ||
            stamp !~ /^\[[0-9][0-9]\/[A-Za-z][A-Za-z][A-Za-z]\/[0-9][0-9][0-9][0-9]:([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$/ ||
            header[5] !~ /^[+-][0-9][0-9][0-9][0-9]\]$/ || status !~ /^[0-9][0-9][0-9]$/) {
            invalid++
            next
        }
        total++
        ip = header[1]
        if (!(ip in ips)) {
            ips[ip] = 1
            unique++
        }
        codes[status]++
        h = substr(stamp, 14, 2) + 0
        hours[h]++
        slot = h * 12 + int(substr(stamp,17,2)/5)
        bucket[slot]++
        if (status ~ /^5/) server5[slot]++
        if (status ~ /^4/) client4[slot]++
        if (!seen[h,ip]++) hourly_ips[h]++
        m = index("JanFebMarAprMayJunJulAugSepOctNovDec",substr(stamp,5,3))
        if (m && (m-1)%3 == 0) {
            day = sprintf("%s.%02d.%s",substr(stamp,9,4),(m+2)/3,substr(stamp,2,2))
            if (first == "" || day < first) first = day
            if (last_day == "" || day > last_day) last_day = day
        }
        if (status ~ /^4/) clients[h]++
        method = url = "-"
        if (split(quoted[2], request, /[[:space:]]+/) >= 2 && request[1] != "" && request[2] != "") {
            method = request[1]
            url = request[2]
            urls[url]++
        }
        if (status ~ /^4/) print substr(stamp, 2) " " substr(header[5], 1, 5), ip, method, url, status > client_file
        if (status ~ /^5/) {
            time = substr(stamp, 2) " " substr(header[5], 1, 5)
            print "error_5xx", time, 1, ip, method, url, status > error_file
        }
    }
    END {
        info = ENVIRON["ANALYZE_STAGE"] "/range"
        print (first == last_day ? first : first " – " last_day) > info
        for (i=0;i<24;i++) printf "%d%s",hourly_ips[i]+0,(i<23 ? "," : "\n") > info
        for (i=0;i<288;i++) printf "%d,%d,%d%s",bucket[i]+0,client4[i]+0,server5[i]+0,(i<287 ? ";" : "\n") > info
        print "total_requests", "总请求数", total + 0
        print "unique_ips", "独立 IP 数", unique + 0
        print "invalid_lines", "跳过的无效日志行", invalid + 0
        print "status_code"
        for (i = 0; i < 1000; i++) {
            code = sprintf("%03d", i)
            if (code in codes) print "status_code", code, codes[code]
        }
        print "hourly_requests"
        for (i = 0; i < 24; i++) print "hourly_requests", sprintf("%02d:00", i), hours[i] + 0
        print "hourly_4xx"
        for (i = 0; i < 24; i++) print "hourly_4xx", sprintf("%02d:00", i), clients[i] + 0
        for (url in urls) print urls[url], url > urls_file
    }
' > "$work/stats"

{
    printf 'top_url\n'
    sort -t $'\t' -k1,1nr -k2,2 -- "$work/urls" |
        awk -F '\t' -v top="$top" 'BEGIN { OFS = "\t" } NR <= top { print "top_url", $2, $1 }'
} > "$work/top"

cat -- "$work/stats" "$work/top" "$work/errors" | ANALYZE_STAGE=$work awk -F '\t' '
    function csv(text) {
        if (text ~ /^[=+@-]/ && text != "-") text = "\047" text
        gsub(/"/, "\"\"", text)
        return "\"" text "\""
    }
    function md(text) {
        gsub(/&/, "\\&amp;", text)
        gsub(/</, "\\&lt;", text)
        gsub(/>/, "\\&gt;", text)
        gsub(/\|/, "\\&#124;", text)
        gsub(/\[/, "\\&#91;", text)
        gsub(/\]/, "\\&#93;", text)
        gsub(/\140/, "\\&#96;", text)
        gsub(/\\/, "\\&#92;", text)
        return text
    }
    BEGIN {
        csv_file = ENVIRON["ANALYZE_STAGE"] "/summary.csv"
        print "metric,key,count,ip,method,url,status" > csv_file
        print "# 访问日志分析\n\n## 请求概况\n\n| 指标 | 数量 |\n| --- | ---: |"
        heading["status_code"] = "状态码分布"
        heading["hourly_requests"] = "按小时请求量"
        heading["hourly_4xx"] = "按小时 4xx 请求量"
        column["hourly_4xx"] = "日志当地时间"
        heading["top_url"] = "热门 URL"
        heading["error_5xx"] = "5xx 错误明细"
        column["status_code"] = "状态码"
        column["hourly_requests"] = "日志当地时间"
        column["top_url"] = "URL"
    }
    NF == 1 {
        printf "\n## %s\n\n", heading[$1]
        if ($1 == "error_5xx") {
            print "| 时间 | IP | 方法 | URL | 状态码 |"
            print "| --- | --- | --- | --- | --- |"
        } else {
            printf "| %s | 请求数 |\n| --- | ---: |\n", column[$1]
        }
        next
    }
    {
        key = $2
        if ($1 == "total_requests" || $1 == "unique_ips" || $1 == "invalid_lines") key = "all"
        printf "%s,%s,%s,%s,%s,%s,%s\n", $1, csv(key), $3, csv($4), csv($5), csv($6), csv($7) > csv_file
        if ($1 == "error_5xx") {
            printf "| %s | %s | %s | %s | %s |\n", md($2), md($4), md($5), md($6), $7
            errors++
        } else {
            printf "| %s | %s |\n", md($2), $3
        }
    }
    END { if (!errors) print "| 无 | | | | |" }
' > "$work/report.md"

web_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/web" && pwd)"
cat "$web_dir/vendor/uPlot.min.css" "$web_dir/report.css" "$web_dir/studio.css" "$web_dir/assistant.css" "$web_dir/reports.css" "$web_dir/console.css" "$web_dir/station.css" "$web_dir/automation.css" "$web_dir/workflow-editor.css" "$web_dir/database.css" "$web_dir/experiments.css" > "$work/style"
cat "$web_dir/vendor/anime.min.js" "$web_dir/vendor/uPlot.iife.min.js" "$web_dir/vendor/icons.js" \
    "$web_dir/vendor/papaparse.min.js" "$web_dir/vendor/markdown-it.min.js" "$web_dir/vendor/katex.min.js" \
    "$web_dir/report.js" "$web_dir/studio.js" "$web_dir/assistant.js" > "$work/app"
{
    printf '\nconst reportTemplate=String.raw`'
    cat "$web_dir/gongwen.tex"
    printf '`;\n'
    printf 'const paperStyle=String.raw`'
    cat "$web_dir/paper.css"
    printf '`;\n'
    cat "$web_dir/reports.js" "$web_dir/console.js" "$web_dir/workflow-editor.js" "$web_dir/automation.js" "$web_dir/database.js" "$web_dir/experiments.js" "$web_dir/station.js"
} >> "$work/app"
# 仅嵌入错误明细。Base64 防止日志中的标签或引号成为可执行 HTML。
{
    printf '\nconst encodedEvents="'
    awk '/^error_5xx,/' "$work/summary.csv" | base64 -w 0
    printf '";\nconst encodedClients="'
    base64 -w 0 "$work/client"
    printf '";\n'
} >> "$work/app"
mapfile -t scope < "$work/range"
LOGOPS_BINS=${scope[2]} LOGOPS_DATES=${scope[0]} LOGOPS_IPS=${scope[1]} \
LOGOPS_JS=$work/app LOGOPS_REPORT_CSS=$work/style LOGOPS_CREDITS=$web_dir/vendor/LICENSES.txt \
    awk -F '\t' -f "$web_dir/report.awk" "$work/summary.csv" > "$work/index.html"

chmod 644 -- "$work/report.md" "$work/summary.csv" "$work/index.html"
mv -fT -- "$work/report.md" "$output/report.md"
mv -fT -- "$work/summary.csv" "$output/summary.csv"
mv -fT -- "$work/index.html" "$output/index.html"
printf '报告已生成：%s/index.html（另含 report.md 和 summary.csv）\n' "$output"
