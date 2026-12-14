#!/usr/bin/env bash
set -euo pipefail

usage() { printf '用法：%s [--help]\n' "$0"; }

if [[ $# -eq 1 && $1 == --help ]]; then
    usage
    exit 0
fi
if (( $# != 0 )); then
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
else
    (
        umask 077
        env_file=$(mktemp .env.XXXXXX)
        trap 'rm -f -- "$env_file"' EXIT
        password=$(od -An -N24 -tx1 /dev/urandom | tr -d '[:space:]')
        sed "s/^DB_PASSWORD=__GENERATED__$/DB_PASSWORD=$password/" .env.example > "$env_file"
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
