#!/usr/bin/env bash
set -Eeuo pipefail
usage() { echo '用法：./ops.sh sync|publish|backup|restore [备份标识]|rotate|daily|compare|--help'; }
case "$#:${1-}" in
    1:--help) usage; exit 0 ;;
    1:sync|1:publish|1:backup|1:restore|1:rotate|1:daily|1:compare|2:restore) ;;
    *) usage >&2; exit 2 ;;
esac
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
action=$1
trap 'echo "运维失败：$action，第 $LINENO 行" >&2' ERR
umask 077
state=.logops
mkdir -p "$state"/{history,backups}
exec 8>"$state/ops.lock"
flock -w 60 8
today=$(date +%F)
db() { docker compose exec -T db "$@"; }
sql() { db psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d "$@"; }

# 将同一天的数据整批替换，COPY 失败时事务自动撤销。
load_metrics() (
    local csv=$1
    {
        [[ -s $csv ]] || { echo '缺少 summary.csv' >&2; exit 1; }
        cat <<'SQL'
BEGIN;
CREATE TABLE IF NOT EXISTS metrics (
 day date NOT NULL DEFAULT CURRENT_DATE, metric text, key text, n bigint,
 ip text, method text, url text, status text
);
CREATE TEMP TABLE incoming (LIKE metrics INCLUDING DEFAULTS) ON COMMIT DROP;
DELETE FROM metrics WHERE day = :'report_day'::date;
COPY incoming(metric,key,n,ip,method,url,status) FROM STDIN WITH (FORMAT csv, HEADER true);
SQL
        cat -- "$csv"
        cat <<'SQL'
\.
INSERT INTO metrics SELECT :'report_day'::date, metric, key, n, ip, method, url, status FROM incoming;
COMMIT;
SQL
    } | sql logops -v report_day="$today"
)

sync_report() (
    exec 7<out
    flock -s 7
    load_metrics out/summary.csv
)

# 与手工分析共用目录锁，先在私有目录生成候选文件。入库失败时不替换旧报表。
publish_report() (
    local candidate name
    exec 7<out
    flock -w 60 7
    for name in report.md summary.csv index.html; do
        [[ ! -d out/$name ]] || { echo "out/$name 是目录" >&2; exit 1; }
    done
    candidate=$(mktemp -d out/.publish.XXXXXXXX)
    trap 'rm -f -- "$candidate"/{index.html,summary.csv,report.md}; rmdir -- "$candidate"' EXIT
    ./analyze.sh --log data/logs/access.log --top 10 --out "$candidate" >/dev/null
    load_metrics "$candidate/summary.csv"
    for name in report.md summary.csv index.html; do
        mv -fT -- "$candidate/$name" "out/$name"
    done
    echo '统计已入库，报表已发布到 out/。'
)

fingerprint() {
    sql "$1" -c 'COPY (SELECT * FROM metrics ORDER BY 1,2,3,4,5,6,7,8) TO STDOUT WITH CSV' | sha256sum | cut -d' ' -f1
}
backup() {
    local dir
    dir=$(mktemp -d "$state/backups/$today.XXXXXXXX")
    db pg_dump -Fc -U postgres logops > "$dir/full.dump"
    fingerprint logops > "$dir/metrics.sha256"
    (cd "$dir" && sha256sum full.dump > dump.sha256)
    ln -sfn "${dir##*/}" "$state/backups/latest"
    echo "全库备份 $dir/full.dump"
}

restore() (
    local dir scratch actual expected
    if (( $# )); then
        [[ $1 =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[A-Za-z0-9]{8}$ ]] ||
            { echo '无效的备份标识' >&2; exit 2; }
        dir="$state/backups/$1"
    else
        dir=$(readlink -e "$state/backups/latest") || { echo '请先执行 make backup' >&2; exit 1; }
    fi
    [[ -d $dir && ! -L $dir && $(realpath -- "$(dirname -- "$dir")") == "$(realpath -- "$state/backups")" ]] ||
        { echo '找不到指定备份' >&2; exit 1; }
    (cd "$dir" && sha256sum -c dump.sha256)
    scratch="drill_${BASHPID}_$RANDOM"
    db createdb -U postgres "$scratch"
    trap 'db dropdb -U postgres "$scratch" || exit 1' EXIT
    db pg_restore --exit-on-error -U postgres -d "$scratch" < "$dir/full.dump"
    actual=$(fingerprint "$scratch")
    expected=$(cat "$dir/metrics.sha256")
    [[ $actual == "$expected" ]] || { echo '恢复后全表校验失败' >&2; exit 1; }
    printf '%s %s rows=%s sha256=%s PASS\n' "$(date -Is)" "${dir##*/}" \
        "$(sql "$scratch" -c 'SELECT count(*) FROM metrics')" "$actual" | tee -a "$state/restore.log"
)

rotate() (
    local yesterday cutoff d name service id stamp
    yesterday=$(date -d 'yesterday' +%F)
    cutoff=$(date -d '6 days ago' +%F)
    mkdir -p "$state/history/$today/report" "$state/history/$yesterday"
    exec 7<out
    flock -s 7
    cp out/{index.html,summary.csv,report.md} "$state/history/$today/report/"
    flock -u 7
    for service in web db; do
        id=$(docker compose ps -q "$service")
        [[ -n $id ]] || { echo "$service 未运行" >&2; exit 1; }
        for stamp in "$yesterday" "$today"; do
            d="$state/history/$stamp"
            docker logs --timestamps --since "$(date -d "$stamp" -Is)" --until "$(date -d "$stamp + 1 day" -Is)" "$id" \
                > "$d/$service.tmp" 2>&1 || { echo "无法读取 $service 日志" >&2; exit 1; }
            if [[ -f $d/$service.log ]]; then
                LC_ALL=C sort -u "$d/$service.log" "$d/$service.tmp" -o "$d/$service.tmp"
            fi
            mv "$d/$service.tmp" "$d/$service.log"
        done
    done
    # 仅清理本项目管理的日期目录，不触碰原始日志、备份和当前报告。
    for d in "$state"/history/*; do
        name=${d##*/}
        [[ -d $d && ! -L $d && $name =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && $name < $cutoff ]] || continue
        rm -rf -- "$d"
    done
    echo "归档保留 $cutoff 至 $today"
)

compare() {
    local base port image before after
    base=$(sed -n 's/^BASELINE_IMAGE=//p' .env)
    port=$(sed -n 's/^APP_PORT=//p' .env)
    image=$(docker compose config --environment | sed -n 's/^LOGOPS_IMAGE=//p')
    docker image inspect "$base" >/dev/null
    DOCKER_BUILDKIT=0 docker build --pull=false -q -f Dockerfile.baseline \
        --build-arg BASELINE_IMAGE="$base" --build-arg APP_PORT="$port" -t logops-baseline:local .
    before=$(docker image inspect -f '{{.Size}}' logops-baseline:local)
    after=$(docker image inspect -f '{{.Size}}' "$image")
    printf 'Debian 单阶段 %s B → Alpine 多阶段 %s B\n' "$before" "$after" | tee "$state/size.log"
    (( after < 100000000 && after < before )) || { echo "镜像未达标" >&2; exit 1; }
}

case "$1" in
    sync) sync_report ;;
    publish) publish_report ;;
    backup) backup ;;
    restore) restore "${@:2}" ;;
    rotate) rotate ;;
    daily)
        publish_report
        rotate
        ;;
    compare) compare ;;
esac
