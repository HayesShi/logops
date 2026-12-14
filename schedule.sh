#!/usr/bin/env bash
set -euo pipefail
usage() { echo '用法：./schedule.sh preview|install|remove|--help'; }
case "$#:${1-}" in
    1:--help) usage; exit 0 ;;
    1:preview|1:install|1:remove) ;;
    *) usage >&2; exit 2 ;;
esac
cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")"
[[ $PWD =~ ^/[A-Za-z0-9_./-]+$ ]] || { echo '定时任务路径仅支持英文、数字、点、斜线、下划线和连字符' >&2; exit 1; }
# 不在用户的 crontab 中设置全局变量，以免改变其他任务。
jobs() {
    sed -n -e "s|/opt/logops|$PWD|g" -e '/^[0-9*]/p' conf/logops.crontab
}
if [[ $1 == preview ]]; then jobs; exit 0; fi
command -v crontab >/dev/null || { echo '缺少 crontab，请安装 cron。' >&2; exit 1; }
if [[ $1 == install ]]; then
    [[ -f .env && -s out/index.html && -x ops.sh && -x check.sh ]] || { echo '请先执行 make up。' >&2; exit 1; }
    command -v docker >/dev/null || { echo '缺少 docker。' >&2; exit 1; }
fi
umask 077
mkdir -p .logops
exec 9>.logops/schedule.lock
flock -w 10 9
tmp=$(mktemp -d)
trap 'rm -f -- "$tmp"/{old,new,err,jobs}; rmdir -- "$tmp"' EXIT
if ! LC_ALL=C crontab -l >"$tmp/old" 2>"$tmp/err"; then
    if ! grep -q '^no crontab for ' "$tmp/err"; then cat "$tmp/err" >&2; exit 1; fi
    : > "$tmp/old"
fi
jobs > "$tmp/jobs"
[[ $(wc -l < "$tmp/jobs") == 2 ]] || { echo '定时配置内容不完整。' >&2; exit 1; }
# 仅匹配本仓库两条完整命令，保留其他项目和用户已有的所有行。
awk 'NR==FNR {job[$0]=1; next} !($0 in job)' "$tmp/jobs" "$tmp/old" > "$tmp/new"
if [[ $1 == install ]]; then cat "$tmp/jobs" >> "$tmp/new"; fi
if cmp -s "$tmp/old" "$tmp/new"; then echo '定时配置未变化。'; exit 0; fi
crontab "$tmp/new"
if [[ $1 == install ]]; then
    echo '已加入当前用户的 crontab，请确认 cron 正在运行，且该用户能访问 Docker。'
else
    echo '已移除本项目的两条定时任务。'
fi
