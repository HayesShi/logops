#!/usr/bin/env bash
set -euo pipefail

usage() {
    printf '用法：%s [--help]\n巡检磁盘、内存、Web 容器和端口。\n' "${0##*/}"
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
if (( status == 0 )); then
    printf '巡检通过：磁盘 %s%%，内存 %s%%，数据库正常，Web 运行于 %s。\n' "$disk" "$mem_percent" "$binding"
fi
exit "$status"
