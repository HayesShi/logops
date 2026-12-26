#!/usr/bin/env bash
# The terminal and the paired UI consume the same measurements.
set -euo pipefail
umask 077
export LC_ALL=C
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

usage() {
    printf '用法：./lab.sh shell [10000|50000|100000] 或 ./lab.sh docker [short|long]\n'
    printf '可选末尾参数 --json 逐行输出事件。默认取前十万行或持续到健康检查失败。\n'
}
bad_args() { usage >&2; exit 2; }
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ $# == 1 && $1 == --help ]] && { usage; exit 0; }
json=0
if [[ ${!#} == --json ]]; then
    json=1
    set -- "${@:1:$#-1}"
fi
(( $# == 1 || $# == 2 )) || bad_args
case $1 in
    shell) size=${2-100000}; [[ $size =~ ^(10000|50000|100000)$ ]] || bad_args ;;
    docker) mode=${2-long}; [[ $mode == short || $mode == long ]] || bad_args ;;
    *) bad_args ;;
esac

[[ -n ${EPOCHREALTIME-} ]] || fail '实验需要 Bash 5 或更新版本。'
mkdir -p .logops
exec 9>.logops/lab.lock
flock -n 9 || fail '另一场实验正在运行。'
work=$(mktemp -d .logops/lab.XXXXXXXX)
cid=
cleanup() {
    if [[ $cid =~ ^[a-f0-9]{64}$ ]]; then docker rm -f "$cid" >/dev/null 2>&1 || true; fi
    rm -f -- "$work/sample"
    rmdir -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'printf "实验中断，出错行 %s。\n" "$LINENO" >&2' ERR

# Work with one immutable snapshot. Filter malformed records outside both timings.
sample=$work/sample
three_passes() {
    local requests ips errors
    requests=$(wc -l < "$sample") || return 1
    ips=$(awk '{print $1}' "$sample" | sort -u -T "$work" | wc -l) || return 1
    errors=$(awk -F'"' '$3 ~ /^[[:space:]]*5[0-9][0-9]([[:space:]]|$)/ {n++} END{print n+0}' "$sample") || return 1
    printf '%d %d %d\n' "$requests" "$ips" "$errors"
}
split_fields() {
    awk -F'"' '{
        split($1, fields, /[[:space:]]+/)
        if (!(fields[1] in seen)) { seen[fields[1]]=1; ips++ }
        if ($3 ~ /^[[:space:]]*5[0-9][0-9]([[:space:]]|$)/) errors++
    } END{print NR, ips+0, errors+0}' "$sample"
}
take_ip() {
    awk -F'"' '{
        p=index($1," ")
        tab=index($1,"\t")
        if (tab && (!p || tab<p)) p=tab
        ip=p ? substr($1,1,p-1) : $1
        if (!(ip in seen)) { seen[ip]=1; ips++ }
        if ($3 ~ /^[[:space:]]*5[0-9][0-9]([[:space:]]|$)/) errors++
    } END{print NR, ips+0, errors+0}' "$sample"
}
measure() {
    local method=$1 start end value
    start=${EPOCHREALTIME/./}
    value=$("$method") || fail '执行日志统计失败。'
    end=${EPOCHREALTIME/./}
    [[ $value == "$reference" ]] || fail '三种方法的统计结果不一致。'
    (( end >= start )) || fail '系统时钟发生变化，请重试。'
    timings[$method]=$((end-start))
}
median() { printf '%d\n' "$@" | sort -n | sed -n 2p; }
shell_lab() {
    local log=data/logs/access.log reference bytes requests ips errors i a b c
    local -a multi=() full=() direct=()
    local -A timings=()
    [[ -r $log && -f $log ]] || fail '请先初始化访问日志。'
    (( $(stat -Lc %s "$log") <= 134217728 )) || fail '实验日志请控制在 128 MiB 以内。'
    awk -F'"' -v limit="$size" '
        NR>limit {exit}
        NF>=3 && $1~/^[^[:space:]]/ && $3~/^[[:space:]]*[0-9][0-9][0-9]([[:space:]]|$)/ {print}
    ' "$log" > "$sample"
    [[ -s $sample ]] || fail '找不到可统计的访问记录。'
    bytes=$(stat -c %s "$sample")
    reference=$(three_passes)
    [[ $(split_fields) == "$reference" && $(take_ip) == "$reference" ]] || fail '预热结果不一致。'
    read -r requests ips errors <<< "$reference"
    if (( json )); then
        printf '{"event":"sample","rows":%d,"ips":%d,"errors":%d,"bytes":%d}\n' "$requests" "$ips" "$errors" "$bytes"
    else
        printf '同一份日志  %d 条请求  %d 个独立 IP  %d 条 5xx\n' "$requests" "$ips" "$errors"
        printf '各预热一次，轮换顺序测三轮。单位为毫秒。\n三遍分别统计各项。单遍拆分用 split，单遍截取用 index 和 substr 提取 IP。\n'
    fi
    for i in 1 2 3; do
        case $i in
            1) measure three_passes; measure split_fields; measure take_ip ;;
            2) measure split_fields; measure take_ip; measure three_passes ;;
            3) measure take_ip; measure three_passes; measure split_fields ;;
        esac
        multi+=("${timings[three_passes]}")
        full+=("${timings[split_fields]}")
        direct+=("${timings[take_ip]}")
        if (( json )); then
            printf '{"event":"trial","round":%d,"three_us":%d,"split_us":%d,"one_us":%d}\n' "$i" "${timings[three_passes]}" "${timings[split_fields]}" "${timings[take_ip]}"
        else
            show_times "第 $i 轮" "${timings[three_passes]}" "${timings[split_fields]}" "${timings[take_ip]}"
        fi
    done
    a=$(median "${multi[@]}"); b=$(median "${full[@]}"); c=$(median "${direct[@]}")
    if (( json )); then
        printf '{"event":"summary","three_us":%d,"split_us":%d,"one_us":%d}\n' "$a" "$b" "$c"
    else
        show_times "中位数" "$a" "$b" "$c"
        printf '每轮扫描输入行数  三遍 %d    两种单遍各 %d    不代表物理磁盘读取量\n' "$((requests*3))" "$requests"
    fi
}
show_times() {
    awk -v label="$1" -v a="$2" -v b="$3" -v c="$4" 'BEGIN{
        printf "%s  三遍 %7.2f  单遍拆分 %7.2f  单遍截取 %7.2f  三项一致\n", label,a/1000,b/1000,c/1000
    }'
}

# The probe runs inside an isolated copy of our image. Record both endpoints from
# the Docker health log so the HTTP observation and the health status agree.
read -r -d '' probe <<'PROBE' || true
code() {
    wget -S -O /dev/null "http://127.0.0.1:$APP_PORT/$1" 2>&1 |
        awk '/HTTP\// && $2 ~ /^[0-9][0-9][0-9]$/ {print $2; exit}'
}
ping=$(code healthz)
report=$(code report/)
echo "$ping $report"
test "$ping" = 200 && test "$report" = 200
PROBE

observe() {
    local phase=$1 now elapsed raw state health failures restarts ping http stamp
    raw=$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}} {{.State.Health.FailingStreak}} {{.RestartCount}}{{range .State.Health.Log}} {{.Start}} {{.Output}}{{end}}' "$cid")
    read -r state health failures restarts _ <<< "$raw"
    [[ $state == running && $restarts == 0 ]] || fail '临时容器意外停止或重启。'
    stamp=$(printf '%s\n' "$raw" | tail -1)
    read -r ping http <<< "$(awk '{print $(NF-1),$NF}' <<< "$stamp")"
    [[ $ping =~ ^[0-9]{3}$ && $http =~ ^[0-9]{3}$ ]] || return 0
    if [[ $phase == init ]]; then
        [[ $health == healthy && $http == 200 && $ping == 200 ]] || return 0
    elif [[ $phase == fault ]]; then
        [[ $http == 503 && $ping == 200 && $failures -gt $last ]] || return 0
        last=$failures
    else
        [[ $health == healthy && $http == 200 && $ping == 200 && $failures == 0 ]] || return 0
    fi
    now=${EPOCHREALTIME/./}
    elapsed=$(((now-start)/1000))
    if (( json )); then
        printf '{"event":"probe","phase":"%s","ms":%d,"status":"%s","health":"%s","streak":%d,"ping":%d,"http":%d,"restarts":%d}\n' \
            "$phase" "$elapsed" "$state" "$health" "$failures" "$ping" "$http" "$restarts"
    else
        printf '%5d ms  %-8s   %3d       %3d      %s    %-9s  重启 %s 次\n' \
            "$elapsed" "$state" "$ping" "$http" "$failures" "$health" "$restarts"
    fi
    if [[ $phase != fault || $mode == short || $health == unhealthy ]]; then ready=1; fi
}
wait_for_probe() {
    local deadline=$((SECONDS+13)) ready=0
    while (( SECONDS < deadline )); do
        observe "$1"
        if (( ready )); then return 0; fi
        sleep 0.15
    done
    fail '未取得预期的健康检查状态，请检查当前 Web 镜像。'
}
docker_lab() {
    local web image start last=0
    web=$(docker compose ps -q web)
    [[ $web =~ ^[a-f0-9]{64}$ ]] || fail '请先启动本项目的 Web 容器。'
    image=$(docker inspect -f '{{.Image}}' "$web")
    [[ $image =~ ^sha256:[a-f0-9]{64}$ ]] || fail '无法识别当前 Web 镜像。'
    # No host ports, secrets, binds or volumes. A time limit also covers a lost terminal.
    cid=$(docker run --rm -d --pull never --network none --read-only --cap-drop ALL \
        --security-opt no-new-privileges --pids-limit 32 --memory 64m \
        --tmpfs /tmp:rw,noexec,nosuid,size=4m,mode=1777 \
        --tmpfs /srv/logops/report:rw,noexec,nosuid,size=1m,mode=1777 \
        --user nginx --label logops.lab=health \
        --health-interval 1s --health-timeout 1s --health-retries 3 --health-cmd "$probe" \
        --entrypoint sh "$image" -ec 'echo lab > /srv/logops/report/index.html; exec timeout 50 nginx -c /etc/logops/nginx.conf -g "daemon off;"')
    [[ $cid =~ ^[a-f0-9]{64}$ ]] || fail '创建临时容器失败。'
    start=${EPOCHREALTIME/./}
    if (( json )); then
        printf '{"event":"container","id":"%.12s","mode":"%s"}\n' "$cid" "$mode"
    else
        printf '隔离容器 %.12s  无外部端口  连续失败 3 次判异常\n' "$cid"
        printf '相对时间  进程     /healthz  /report/  连败  Docker 健康状态\n'
    fi
    wait_for_probe init
    docker exec "$cid" mv /srv/logops/report/index.html /srv/logops/report/held
    wait_for_probe fault
    docker exec "$cid" mv /srv/logops/report/held /srv/logops/report/index.html
    wait_for_probe restored
    docker rm -f "$cid" >/dev/null
    cid=
    if (( json )); then printf '{"event":"cleaned"}\n'
    else printf '临时容器已清理，正式 Web 未参与故障演练。\n'; fi
}

case $1 in
    shell) shell_lab ;;
    docker) docker_lab ;;
esac
