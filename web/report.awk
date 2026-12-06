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
    printf "<tr><th scope=\"row\">%s</th><td>%s</td><td>%s</td></tr>\n", html(label), integer(amount), percent(amount, total)
}

function metric(title, value, note, tone) {
    printf "<div class=\"metric %s\"><dt>%s</dt><dd><strong>%s</strong><span>%s</span></dd></div>\n", tone, title, integer(value), note
}

function empty(columns, message) {
    printf "<tr><td colspan=\"%d\" class=\"empty\">%s</td></tr>\n", columns, message
}

BEGIN {
    stylesheet = ENVIRON["LOGOPS_REPORT_CSS"]
    print "<!doctype html>"
    print "<html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
    print "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
    print "<title>访问日志报告 · Logops</title><style>"
    while ((css_status = getline rule < stylesheet) > 0) print rule
    if (css_status < 0) exit 1
    close(stylesheet)
    print "</style></head><body>"
}

NF < 3 { next }
$1 == "total_requests"   { total = $3 + 0 }
$1 == "unique_ips"       { unique = $3 + 0 }
$1 == "invalid_lines"    { invalid = $3 + 0 }
$1 == "hourly_requests"  { hour[$2] = $3 + 0 }
$1 == "top_url"          { path[++paths] = $2; hits[paths] = $3 + 0 }
$1 == "status_code"      { status[++statuses] = $2; counts[statuses] = $3 + 0 }
$1 == "error_5xx" {
    errors++
    if (errors <= 12) {
        error_row[errors] = "<tr><td>" html($2) "</td><td>" html($4) "</td><td>" html($5) "</td><td>" html($6) "</td><td>" html($7) "</td></tr>"
    }
}

END {
    if (css_status < 0) exit 1
    print "<header class=\"banner\"><div class=\"shell heading\">"
    print "<div><div class=\"product\">Logops</div><h1>访问日志报告</h1>"
    printf "<p class=\"source\">数据来源 <code>%s</code> · 全部有效记录", html(ENVIRON["LOGOPS_REPORT_SOURCE"])
    if (invalid) printf " · 已跳过 %s 行无效记录", integer(invalid)
    print "</p></div>"
    print "<nav class=\"downloads\" aria-label=\"报告导出\"><a href=\"report.md\" download>下载 Markdown</a><a class=\"primary\" href=\"summary.csv\" download>下载 CSV</a></nav></div></header>"
    print "<main class=\"shell\">"
    print "<dl class=\"metrics\" aria-label=\"关键指标\">"
    metric("有效请求", total, "成功解析的日志记录", "")
    metric("独立 IP", unique, "按客户端 IP 去重", "")
    metric("5xx 请求", errors, "占有效请求 " percent(errors, total), "error")
    print "</dl>"
    print "<section class=\"card trend\" aria-labelledby=\"trend-title\">"
    print "<div class=\"card-head\"><div><h2 id=\"trend-title\">按小时分布</h2><p>按日志中的本地小时聚合，以请求数计。</p></div>"
    peak = 0
    for (i = 0; i < 24; i++) {
        key = sprintf("%02d:00", i)
        if (hour[key] > peak) { peak = hour[key]; peak_hour = key; ties = 1 }
        else if (peak && hour[key] == peak) ties++
    }
    if (peak) {
        peak_label = ties > 1 ? ties " 个时段并列" : peak_hour
        printf "<p class=\"peak\">峰值 <strong>%s 次</strong> · %s</p>\n", integer(peak), peak_label
    }
    print "</div><div class=\"chart\" aria-hidden=\"true\">"
    for (i = 0; i < 24; i++) {
        key = sprintf("%02d:00", i)
        height = peak ? 100 * hour[key] / peak : 0
        if (height > 0 && height < 3) height = 3
        printf "<div class=\"hour\" title=\"%s · %s 次\"><div class=\"track\"><i class=\"bar%s\" style=\"height:%.2f%%\"></i></div><span>%s</span></div>\n", key, integer(hour[key]), (peak && hour[key] == peak ? " highest" : ""), height, (i % 4 == 0 || i == 23 ? substr(key, 1, 2) : "")
    }
    print "</div><details class=\"hour-details\"><summary>查看逐小时数值</summary><div class=\"table-wrap\">"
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
    if (errors > 12) printf "<p>共 %s 条，按日志顺序显示前 12 条。<a href=\"summary.csv\" download>下载 CSV 查看完整明细</a></p>\n", integer(errors)
    if (errors && errors <= 12) printf "<p>共 %s 条，按日志顺序显示。</p>\n", integer(errors)
    print "</div></div>"
    print "<div class=\"table-wrap\"><table><thead><tr><th scope=\"col\">日志时间</th><th scope=\"col\">客户端 IP</th><th scope=\"col\">方法</th><th scope=\"col\">请求路径</th><th scope=\"col\">状态码</th></tr></thead><tbody>"
    for (i = 1; i <= errors && i <= 12; i++) print error_row[i]
    if (!errors) empty(5, "未发现 5xx 请求。")
    print "</tbody></table></div></section></main></body></html>"
}
