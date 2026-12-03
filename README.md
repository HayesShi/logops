# Logops 日志分析服务

Logops 用 Bash 分析 Nginx Combined 格式的访问日志，用 Docker Compose 启动报告服务。演示环境为 Linux、Docker 和 Docker Compose v2，执行账户需能运行 `docker ps`。

## 启动

在项目目录执行三条命令：

```bash
./init.sh
./deploy.sh
./check.sh
```

初始化会生成 10 万行可复现的样例日志。访问部署脚本打印的地址，默认是 `http://127.0.0.1:8080/report/`。端口可在 `.env` 中修改，容器只向部署机器的本机地址发布端口。

离线演示前，先在目标机缓存 `.env` 中 `NGINX_BASE_IMAGE` 指定的镜像。可联网时执行 `docker pull ghcr.io/nginx/nginx-unprivileged:1.28-alpine`，也可在联网机器用 `docker save` 导出，到目标机用 `docker load` 导入。首次部署会在目标机本地构建项目镜像。

## 演示顺序

1. 克隆仓库，展示 `git log --oneline` 和根目录文件。
2. 连跑两次 `./init.sh`，确认第二次跳过已有 `.env` 和日志。
3. 执行下方命令，打开两个报告文件，用 `wc -l`、`awk` 或 `sort -u` 核对三项指标。
4. 执行 `./deploy.sh`，用 `docker compose ps` 查看健康状态，在浏览器打开报告。
5. 运行 `docker compose stop web`，再执行 `./check.sh; echo "$?"` 和 `tail -n 3 out/alert.log`。用 `./deploy.sh` 恢复服务。
6. 用 `docker inspect --format '{{json .Mounts}}' "$(docker compose ps -q web)"` 展示挂载，重启后检查日志与报告仍可读取。

```bash
./analyze.sh --log data/logs/access.log --top 10 --out out
wc -l < data/logs/access.log
awk '{print $1}' data/logs/access.log | sort -u | wc -l
awk '$9 ~ /^5[0-9][0-9]$/ {n++} END {print n+0}' data/logs/access.log
```

## 答辩要点

- 初始化、分析、部署和巡检分成独立脚本，方便单独测试和安排定时任务。报表用同一条分析命令手工执行、部署触发或由 cron 调用。
- Bash 在宿主机处理日志，唯一的 Web 容器只读取并发布结果。日志和报告留在宿主机目录，容器重建时依旧能读取。
- 磁盘超过 80% 或内存超过 90% 时告警，这两个值来自验收要求。内存按 `MemAvailable` 估算剩余可用容量，告警统一写入 `out/alert.log`。
- `.env` 用不覆盖已有目标的文件链接写入。`docker compose down` 删除服务和网络，绑定挂载目录中的日志与报告由宿主机保留。cron 使用绝对路径和固定 `PATH`。

## 定时任务

`conf/logops.crontab` 提供每日报告和每五分钟巡检两个任务。将模板中的 `/opt/logops` 替换为仓库实际绝对路径，把两条任务加入有 Docker 权限的用户的 `crontab -e`。

设计和实测结果见[设计报告](docs/设计报告.md)。

## 分工表

| 姓名 | 学号 | 角色 | 负责模块 |
| --- | --- | --- | --- |
| | | | |
| | | | |
| | | | |
| | | | |
