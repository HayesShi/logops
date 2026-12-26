#!/usr/bin/env bash
set -euo pipefail

usage() {
    printf '用法：%s [--help]\n巡检主机、容器、端口、数据库和报表可用性，输出 .logops/check.prom。\n' "${0##*/}"
}

case "${#}:${1-}" in
    0:) ;;
    1:--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
esac

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if ! mkdir -p out; then
    printf '无法创建巡检输出目录 out。\n' >&2
    exit 1
fi

export LC_ALL=C
status=0
alert() {
    local message
    printf -v message '[%(%F %T %z)T] %s' -1 "$1"
    printf '%s\n' "$message" >&2
    if ! printf '%s\n' "$message" >> out/alert.log; then
        printf '无法写入 out/alert.log。\n' >&2
    fi
    status=1
}

if disk=$(df -P . | awk 'NR == 2 { sub(/%$/, "", $5); print $5 }') &&
    [[ $disk =~ ^[0-9]+$ ]]; then
    if (( disk > 80 )); then
        alert "项目所在文件系统已用 ${disk}%，超过 80%。"
    fi
else
    alert '无法读取项目所在文件系统的使用率。'
fi

if memory=$(free -b | awk '
    /^Mem:/ && $2 > 0 && $7 ~ /^[0-9]+$/ {
        used = $2 - $7
        printf "%.1f %d\n", 100 * used / $2, (10 * used > 9 * $2)
        found = 1
    }
    END { exit !found }
'); then
    read -r mem_percent mem_high <<< "$memory"
    if (( mem_high )); then
        alert "内存已用 ${mem_percent}%，超过 90%。"
    fi
else
    alert '无法读取 Linux 内存使用率。'
fi

if ! running=$(docker compose ps --status running --services web); then
    alert '无法查询 Web 容器，请检查 Docker 和 Compose。'
elif [[ $running != web ]]; then
    alert 'Web 容器未运行。'
elif ! binding=$(docker compose port web "$(sed -n 's/^APP_PORT=//p' .env)") || [[ -z $binding ]]; then
    alert 'Web 容器没有发布访问端口。'
fi

for service in db web; do
    if ! id=$(docker compose ps -q "$service") || [[ -z $id ]] ||
        [[ $(docker inspect -f '{{.State.Health.Status}}' "$id") != healthy ]]; then
        alert "$service 健康检查未通过。"
    fi
done
# Probe through the published host port. A healthy nginx alone cannot prove reports are readable.
http_ok() {
    # Positional arguments are expanded by the child shell.
    # shellcheck disable=SC2016
    timeout 6 bash -c '
        exec 3<>"/dev/tcp/127.0.0.1/$1" || exit 1
        printf "GET %s HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n" "$2" >&3
        IFS= read -r status <&3 || exit 1
        [[ $status == "HTTP/1."?" 200 "* ]] || exit 1
        while IFS= read -r header <&3 && [[ $header != $3 ]]; do :; done
        IFS= read -r first <&3 || exit 1
        [[ $first == "$4"* ]] || exit 1
        cat <&3 >/dev/null
    ' bash "$1" "$2" $'\r' "$3"
}
web_ok=0
age=-1
limit=$(sed -n 's/^REPORT_MAX_AGE_HOURS=//p' .env 2>/dev/null || :)
limit=${limit:-26}
if [[ ! $limit =~ ^[1-9][0-9]{0,4}$ ]]; then
    alert 'REPORT_MAX_AGE_HOURS 配置无效。'
elif modified=$(stat -c %Y out/index.html 2>/dev/null); then
    age=$(( $(date +%s) - modified ))
    if (( age < 0 || age > limit * 3600 )); then alert "报告时间异常，距今 ${age} 秒，上限 ${limit} 小时。"; fi
else
    alert '报告首页不存在。'
fi
port=$(sed -n 's/^WEB_PORT=//p' .env 2>/dev/null || :)
bind_ip=$(sed -n 's/^WEB_BIND=//p' .env 2>/dev/null || :)
if [[ ${binding:-} == "${bind_ip:-127.0.0.1}:$port" && $port =~ ^[0-9]{1,5}$ ]]; then
    if http_ok "$port" /healthz ok && http_ok "$port" /report/ '<!doctype html>' &&
        http_ok "$port" /report/summary.csv 'metric,key,count,' && http_ok "$port" /report/report.md '# 访问日志分析'; then
        web_ok=1
    else
        alert "端口 $port 的健康页或报表访问失败。"
    fi
else
    alert '实际发布端口与 .env 不一致或尚未绑定。'
fi
if ! docker compose exec -T db psql -XqAt -U postgres -d logops -v ON_ERROR_STOP=1 \
        -c 'SELECT 1 FROM metrics LIMIT 1' | grep -qx 1; then
    alert '数据库未能读出指标记录。'
fi
# A local Prometheus textfile collector can read this file. No endpoint or secrets are exposed.
publish() (
    umask 077
    mkdir -p .logops || return 1
    file=$(mktemp .logops/check.XXXXXX) || return 1
    trap 'rm -f -- "$file"' EXIT
    {
        printf 'logops_check_success %d\nlogops_http_success %d\n' "$((1-status))" "$web_ok"
        printf 'logops_report_age_seconds %s\nlogops_last_check_timestamp_seconds %s\n' "$age" "$(date +%s)"
        printf 'logops_disk_usage_percent %s\nlogops_memory_usage_percent %s\n' "${disk:-NaN}" "${mem_percent:-NaN}"
    } > "$file" && mv -fT "$file" .logops/check.prom
)
if ! publish; then alert '巡检指标写入失败。'; fi

if (( status == 0 )); then
    printf '巡检通过：磁盘 %s%%，内存 %s%%，数据库正常，Web 运行于 %s。\n' "$disk" "$mem_percent" "$binding"
fi
exit "$status"
