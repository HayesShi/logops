#!/usr/bin/env bash
set -euo pipefail

usage() {
    printf '用法：%s [--help]\n构建并部署服务，更新日志报告。\n' "${0##*/}"
}

case "${#}:${1-}" in
    0:) ;;
    1:--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
esac

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if [[ ! -r .env || ! -r data/logs/access.log ]]; then
    printf '缺少 .env 或 data/logs/access.log，请先执行 ./init.sh。\n' >&2
    exit 1
fi

umask 077
mkdir -p .logops
mkdir -p .logops/console
chmod 755 .logops/console
exec 9>.logops/deploy.lock
if ! flock -n 9; then
    printf '无法获得部署锁，请确认没有另一轮部署正在执行。\n' >&2
    exit 1
fi
good_config="$PWD/.logops/compose.good.yml"
new_config="$PWD/.logops/compose.next.yml"
compose=(docker compose --project-directory "$PWD")
start_args=(-d --no-build --no-deps --pull never --wait --wait-timeout 60 web)
db_started=0
previous_image=
previous_config=
activated=0
stage=检查配置

finish() {
    local status=$?
    trap - EXIT
    if (( status != 0 )); then
        printf '部署失败（%s）。\n' "$stage" >&2
        if (( activated )); then
            "${compose[@]}" logs --tail 12 web >&2 || :
            if [[ -n $previous_image ]]; then
                if docker image tag "$previous_image" "$previous_tag" &&
                    "${compose[@]}" -f "$previous_config" up "${start_args[@]}"; then
                    printf '已恢复部署前运行的 Web 服务。\n' >&2
                else
                    printf '恢复旧 Web 服务失败，请检查 Compose 日志。\n' >&2
                fi
            elif "${compose[@]}" rm --stop --force web; then
                printf '已移除本次未成功部署的 Web 容器。\n' >&2
            else
                printf '清理失败，请检查 Web 容器状态。\n' >&2
            fi
        fi
    fi
    if (( status != 0 && db_started )); then
        "${compose[@]}" stop db || printf '数据库停止失败。\n' >&2
    fi
    rm -f -- "$new_config"
    exit "$status"
}

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" config > "$new_config"
candidate=("${compose[@]}" -f "$new_config")
base_image=$("${compose[@]}" config --environment | awk '/^NGINX_BASE_IMAGE=/ { sub(/^[^=]*=/, ""); print }')
if [[ -z $base_image ]] || ! docker image inspect "$base_image" >/dev/null 2>&1; then
    printf '本机没有基础镜像 %s，请先按 README 缓存镜像。\n' "$base_image" >&2
    exit 1
fi
previous_container=$("${compose[@]}" ps --status running --quiet web)
if [[ -n $previous_container ]]; then
    # 保存运行容器使用的镜像 ID，避免构建新镜像时覆盖旧标签。
    previous_image=$(docker inspect --format '{{.Image}}' "$previous_container")
    previous_config="$new_config"
    if [[ -f $good_config ]]; then
        previous_config="$good_config"
    fi
    previous_tag=$(docker inspect --format '{{.Config.Image}}' "$previous_container")
fi

stage=检查数据库镜像
db_image=$("${compose[@]}" config --environment | sed -n 's/^DB_IMAGE=//p')
docker image inspect "$db_image" >/dev/null || { echo '请先导入 postgres-base.tar.gz' >&2; exit 1; }
stage=构建镜像
DOCKER_BUILDKIT=0 COMPOSE_BAKE=false "${candidate[@]}" build web
stage=数据库就绪
if [[ -z $(docker compose ps -q --status running db) ]]; then db_started=1; fi
"${candidate[@]}" up -d --no-build --no-recreate --pull never --wait --wait-timeout 90 db
stage=启动服务并等待健康
activated=1
"${candidate[@]}" up "${start_args[@]}"
stage='读取 Web 端口'
binding=$("${candidate[@]}" port web "$(sed -n 's/^APP_PORT=//p' .env)")
port=${binding##*:}
[[ $port =~ ^[0-9]+$ ]]
stage=生成报告并保存每日统计
./ops.sh publish
stage=保存部署记录
mv -f -- "$new_config" "$good_config"
address=$(sed -n 's/^PUBLIC_IP=//p' .env)
if [[ $binding == 127.0.0.1:* ]]; then
    printf '部署完成，本机报表：http://127.0.0.1:%s/report/\n' "$port"
else
    printf '部署完成，浏览器打开 http://%s:%s/\n' "${address:-服务器公网IP}" "$port"
fi
