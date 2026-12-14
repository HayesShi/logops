function html(value) {
    gsub(/&/, "\\&amp;", value)
    gsub(/</, "\\&lt;", value)
    gsub(/>/, "\\&gt;", value)
    gsub(/"/, "\\&quot;", value)
    return value
}

function integer(value, text, tail) {
    text = sprintf("%.0f", value)
    while (length(text) > 3) {
        tail = "," substr(text, length(text) - 2) tail
        text = substr(text, 1, length(text) - 3)
    }
    return text tail
}

function percent(part, whole) {
    return sprintf("%.2f%%", whole ? 100 * part / whole : 0)
}

function row(label, amount) {
    printf "<tr><th scope=\"row\" style=\"--share:%s\">%s</th><td>%s</td><td>%s</td></tr>\n", percent(amount,total), html(label), integer(amount), percent(amount, total)
}

function metric(title, value, badge, tone) {
    printf "<div class=\"metric %s\"><dt>%s</dt><dd><strong>%s</strong>%s</dd></div>\n", tone,title,integer(value),badge
}

# 本项目 CSV 的文本字段始终带引号，逗号和双引号可出现在路径中。
function decode(line,    n,field) {
    while (length(line)) {
        if (!match(line, /^("([^"]|"")*"|[^",]+)(,|$)/)) return 0
        field = substr(line,1,RLENGTH)
        line = substr(line,RLENGTH+1)
        sub(/,$/,"",field)
        if (substr(field,1,1) == "\"") {
            field = substr(field,2,length(field)-2)
            gsub(/""/,"\"",field)
        }
        $(++n) = field
    }
    return n
}

function empty(columns, message) {
    printf "<tr><td colspan=\"%d\" class=\"empty\">%s</td></tr>\n", columns, message
}

BEGIN {
    stylesheet = ENVIRON["LOGOPS_REPORT_CSS"]
    print "<!doctype html>"
    print "<html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
    print "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
    print "<title>Logops · 访问分析</title><style>"
    while ((css_status = getline rule < stylesheet) > 0) print rule
    if (css_status < 0) exit 1
    close(stylesheet)
    print "</style></head><body>"
}

NR == 1 { next }
{ if (decode($0) != 7) { bad = 1; exit 1 } }
$1 == "total_requests"   { total = $3 + 0 }
$1 == "unique_ips"       { unique = $3 + 0 }
$1 == "invalid_lines"    { invalid = $3 + 0 }
$1 == "hourly_requests"  { hour[$2] = $3 + 0 }
$1 == "hourly_4xx"       { client[$2] = $3 + 0 }
$1 == "top_url"          { path[++paths] = $2; hits[paths] = $3 + 0 }
$1 == "status_code"      { status[++statuses] = $2; counts[statuses] = $3 + 0 }
$1 == "error_5xx" {
    errors++
    faults[substr($2,13,2) ":00"]++
    if (errors <= 12) {
        error_row[errors] = "<tr><td>" html($2) "</td><td>" html($4) "</td><td>" html($5) "</td><td>" html($6) "</td><td>" html($7) "</td></tr>"
    }
}

END {
    if (bad || css_status < 0) exit 1
    print "<header class=\"banner\"><div class=\"shell heading\">"
    print "<div><div class=\"product\"><i></i> Logops</div><h1>访问分析</h1></div>"
    print "<nav class=\"downloads\" aria-label=\"导出\"><a href=\"report.md\" download>Markdown ↓</a><a class=\"primary\" href=\"summary.csv\" download>CSV ↓</a></nav></div></header>"
    printf "<main class=\"shell\" data-invalid=\"%d\" data-valid=\"%d\" data-bins=\"%s\" data-range=\"%s\" data-ips=\"%s\">\n", invalid, total,html(ENVIRON["LOGOPS_BINS"]),html(ENVIRON["LOGOPS_DATES"]),html(ENVIRON["LOGOPS_IPS"])
    if (invalid) printf "<p>已跳过 %s 行无效记录</p>", integer(invalid)
    print "<dl class=\"metrics\" aria-label=\"关键指标\">"
    metric("有效请求", total, "", "")
    metric("独立 IP", unique, "", "")
    metric("5xx 请求", errors, "<small>" percent(errors,total) "</small>", "error")
    print "</dl>"
    print "<section class=\"card trend\" aria-labelledby=\"trend-title\">"
    print "<div class=\"card-head\"><h2 id=\"trend-title\">分时流量</h2><div class=\"switch\"><button aria-pressed=\"true\">全部请求</button><button aria-pressed=\"false\">5xx</button><button aria-pressed=\"false\">4xx</button></div>"
    peak = 0
    for (i = 0; i < 24; i++) {
        key = sprintf("%02d:00", i)
        if (hour[key] > peak) { peak = hour[key]; peak_hour = key }
    }
    if (!peak) peak_hour="00:00"
    printf "<output aria-live=\"polite\">%s · %s 次 · %s</output></div>\n", peak_hour,integer(peak),percent(peak,total)
    print "<div class=\"chart\" role=\"group\" aria-label=\"小时流量\">"
    for (i = 0; i < 24; i++) {
        key = sprintf("%02d:00", i)
        height = peak ? 100 * hour[key] / peak : 0
        label = key " · " integer(hour[key]) " 次 · " percent(hour[key],total)
        printf "<button data-client=\"%d\" data-errors=\"%d\" class=\"hour\" aria-pressed=\"%s\" aria-label=\"%s\"><span class=\"track\"><i class=\"bar\" style=\"height:%.3f%%\"></i></span><span>%s</span></button>\n", client[key]+0,faults[key]+0,(key==peak_hour?"true":"false"),label,height,(i%3==0 || i==23 ? substr(key,1,2) : "&nbsp;")
    }
    print "</div><details class=\"hour-details\"><summary>逐小时请求明细</summary><div class=\"table-wrap\">"
    print "<table aria-label=\"逐小时请求数\"><thead><tr><th scope=\"col\">小时</th><th scope=\"col\">请求数</th><th scope=\"col\">占比</th></tr></thead><tbody>"
    for (i = 0; i < 24; i++) { key = sprintf("%02d:00", i); row(key, hour[key]) }
    print "</tbody></table></div></details></section>"
    print "<div class=\"tables\">"
    print "<section class=\"card\" aria-labelledby=\"url-title\"><div class=\"card-head\"><h2 id=\"url-title\">热门 URL</h2></div>"
    print "<div class=\"table-wrap\"><table><thead><tr><th scope=\"col\">请求路径</th><th scope=\"col\">请求数</th><th scope=\"col\">占比</th></tr></thead><tbody>"
    for (i = 1; i <= paths; i++) row(path[i], hits[i])
    if (!paths) empty(3, "暂无可统计的请求路径。")
    print "</tbody></table></div></section>"
    print "<section class=\"card\" aria-labelledby=\"status-title\"><div class=\"card-head\"><h2 id=\"status-title\">HTTP 状态码</h2></div>"
    print "<div class=\"table-wrap\"><table><thead><tr><th scope=\"col\">状态码</th><th scope=\"col\">请求数</th><th scope=\"col\">占比</th></tr></thead><tbody>"
    for (i = 1; i <= statuses; i++) row(status[i], counts[i])
    if (!statuses) empty(3, "暂无有效状态码。")
    print "</tbody></table></div></section></div>"
    print "<section class=\"card errors\" aria-labelledby=\"error-title\"><div class=\"card-head\"><div><h2 id=\"error-title\">5xx 错误明细</h2>"
    if (errors > 12) printf "<p>前 12 条 / 共 %s 条</p>\n", integer(errors)
    print "</div></div>"
    print "<div class=\"table-wrap\"><table><thead><tr><th scope=\"col\">日志时间</th><th scope=\"col\">客户端 IP</th><th scope=\"col\">方法</th><th scope=\"col\">请求路径</th><th scope=\"col\">状态码</th></tr></thead><tbody>"
    for (i = 1; i <= errors && i <= 12; i++) print error_row[i]
    if (!errors) empty(5, "未发现 5xx 请求。")
    print "</tbody></table></div></section></main><script>"
    script = ENVIRON["LOGOPS_JS"]
    while ((rc = getline line < script) > 0) print line
    if (rc < 0) exit 1
    print "</script><!--"
    while ((rc = getline line < ENVIRON["LOGOPS_CREDITS"]) > 0) print line
    if (rc < 0) exit 1
    print "--></body></html>"
}
