#!/usr/bin/env bash
set -euo pipefail
usage() { echo "用法：$0 [--ai | --offline | --help]  --ai 必须连上 DeepSeek，--offline 直接离线"; }
case "$#:${1-}" in
    0:|1:--ai|1:--offline) ;;
    1:--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
esac
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if ! command -v python3 >/dev/null; then
    echo '课堂扩展需要 Python 3。静态报告仍可通过部署地址访问。' >&2
    exit 1
fi
if [[ ! -r .env || ! -f out/index.html || ! -d .logops/console ]]; then
    echo '请先执行 ./init.sh 和 ./deploy.sh。' >&2
    exit 1
fi
umask 077
exec python3 classroom.py "$@"
