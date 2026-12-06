# Logops 日志分析服务

Logops 用 Bash 分析 Nginx Combined 访问日志，生成浏览器报告、Markdown 和 CSV。Docker Compose 运行 Nginx，在本机提供报告入口。

## 快速开始

适用环境为 Ubuntu 22.04、Docker 24 和 Compose v2。当前用户需能运行 `docker ps`。

离线演示时先用 `docker load -i nginx-base.tar.gz` 导入随项目交付的镜像。联网环境可以执行 `docker pull ghcr.io/nginx/nginx-unprivileged:1.28-alpine`。

```bash
./init.sh
./deploy.sh
./check.sh
```

首次运行会生成 10 万行样例日志。打开部署命令打印的地址，默认是 `http://127.0.0.1:8080/report/`。端口在 `.env` 中配置。分析脚本也可以单独运行，运行后可直接打开 `out/index.html`。

## 报告怎么读

| 文件 | 用途 |
| --- | --- |
| `out/index.html` | 先看有效请求、独立 IP 和 5xx 比例。下一屏按小时、URL 和状态码展开，5xx 表显示最先出现的 12 条 |
| `out/report.md` | 适合放进 Git 仓库或交验，包含完整 5xx 明细 |
| `out/summary.csv` | 可在 Excel 中打开，包含六类指标与完整明细。筛选 `metric` 列的 `error_5xx` 可单独查看 5xx 请求 |

统计范围为本次输入日志中的全部有效记录。独立 IP 按客户端 IP 去重，小时按日志内的本地时刻归组，状态码和 URL 的占比均以有效请求数为分母。无效日志行会单独计数。

## 项目结构

- 根目录的五个 Bash 脚本负责初始化、样例日志、分析、部署和巡检。
- `conf/` 包含 Nginx 配置和 cron 模板。`compose.yml` 定义服务、端口和只读挂载。
- `web/` 单独保存 HTML 渲染和样式。生成的 HTML 自带样式，断网也能打开。
- `data/logs/` 保存输入，`out/` 保存生成结果。设计与验收过程见[设计报告](docs/设计报告.md)。

## 验收演示

1. 克隆仓库，运行 `git log --oneline`，查看提交记录。
2. 连续执行两次 `./init.sh`，确认第二次跳过已有配置和日志。
3. 执行下面的分析和核对命令，对照报告首页的三个核心数值。
4. 执行 `./deploy.sh`，查看 `docker compose ps`，再打开部署地址。
5. 执行 `docker compose stop web`，运行 `./check.sh` 并核对退出码 1 和 `out/alert.log`。再用 `./deploy.sh` 恢复服务。
6. 用 `docker inspect` 查看只读挂载。重启后再次访问报告，核对日志和报表仍可读取。

```bash
./analyze.sh --log data/logs/access.log --top 10 --out out
wc -l < data/logs/access.log
awk '{print $1}' data/logs/access.log | sort -u | wc -l
awk '$9 ~ /^5[0-9][0-9]$/ {n++} END {print n+0}' data/logs/access.log
```

## 设计取舍

分析和巡检独立成脚本，便于分别调度和核对。Nginx 只负责发布生成结果，日志和报告留在宿主机，重建容器不会清除。巡检按课设要求在磁盘超过 80% 或内存超过 90% 时告警。

## 定时任务

`conf/logops.crontab` 提供每天 01:00 生成报告和每五分钟巡检。将其中的 `/opt/logops` 替换为本项目的绝对路径，再把任务加入具备 Docker 权限的用户的 `crontab`。

## 实现参考

- 报告采用总览、小时分布、URL 和状态码的阅读顺序，参考 [GoAccess](https://github.com/allinurl/goaccess)。
- Compose 配置与运行文档的组织参考 [Docker Awesome Compose](https://github.com/docker/awesome-compose)。镜像使用 [NGINX Unprivileged](https://github.com/nginx/docker-nginx-unprivileged)。

## 分工表

| 姓名 | 学号 | 角色 | 负责模块 |
| --- | --- | --- | --- |
| | | | |
| | | | |
| | | | |
| | | | |
