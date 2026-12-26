#!/usr/bin/env bash
set -euo pipefail

usage() { printf '用法：%s [--public 公网IPv4] [--help]\n' "$0"; }

if [[ $# -eq 1 && $1 == --help ]]; then
    usage
    exit 0
fi
public_ip=
if [[ $# == 2 && $1 == --public ]]; then
    public_ip=$2
    if ! awk -F. 'NF != 4 {exit 1} {for(i=1;i<=4;i++) if($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i>255) exit 1}' <<< "$public_ip" ||
        [[ $public_ip == *$'\n'* || $public_ip == 0.* || $public_ip == 127.* ]]; then
        usage >&2
        exit 2
    fi
elif (( $# != 0 )); then
    usage >&2
    exit 2
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
trap 'printf "初始化失败（第 %s 行）\n" "$LINENO" >&2' ERR

for dependency in bash docker awk flock grep sed sort gzip timeout stat base64 sha256sum mktemp date cut df od head cat tr cmp wc; do
    if ! command -v "$dependency" >/dev/null; then
        printf '缺少依赖：%s\n' "$dependency" >&2
        exit 1
    fi
done
if ! docker compose version >/dev/null 2>&1; then
    printf '缺少 Docker Compose v2，请先安装插件。\n' >&2
    exit 1
fi

mkdir -p -- data/logs out conf

if [[ -f .env ]]; then
    printf '.env 已存在，跳过。\n'
    if [[ -n $public_ip ]] && ! grep -Fxq "PUBLIC_IP=$public_ip" .env; then
        echo '已有 .env 与指定公网地址不同。请检查 WEB_BIND、PUBLIC_IP，确认后再部署。' >&2
        exit 1
    fi
else
    (
        umask 077
        env_file=$(mktemp .env.XXXXXX)
        trap 'rm -f -- "$env_file"' EXIT
        password=$(od -An -N24 -tx1 /dev/urandom | tr -d '[:space:]')
        sed "s/^DB_PASSWORD=__GENERATED__$/DB_PASSWORD=$password/" .env.example > "$env_file"
        if [[ -n $public_ip ]]; then
            sed -i -e 's/^WEB_BIND=.*/WEB_BIND=0.0.0.0/' -e "s/^PUBLIC_IP=.*/PUBLIC_IP=$public_ip/" "$env_file"
            printf '课堂模式将对外提供样例报告，请仅使用课程样例数据。\n'
        fi
        if ln -T -- "$env_file" .env 2>/dev/null; then
            printf '.env 已生成。\n'
        elif [[ -f .env ]]; then
            printf '.env 已存在，跳过。\n'
        else
            printf '无法创建 .env。\n' >&2
            exit 1
        fi
    )
fi

./sample.sh
printf '初始化完成。\n'
