# Logops 日志分析服务

Logops 用 Bash 分析 Nginx Combined 访问日志，生成浏览器报告、Markdown 和 CSV。Nginx 在本机发布报告，PostgreSQL 按运行日期保存指标。

## 快速开始

适用环境为 Ubuntu 22.04、Docker 24 和 Compose v2。当前用户需能运行 `docker ps`。

在项目目录执行以下三条命令。提前确认两个基础镜像已缓存。云上演示时，第一行改为 `./init.sh --public 公网IP`，把末尾占位符换成实例公网 IPv4。

```bash
./init.sh
./deploy.sh
./check.sh
```

### 云服务器课堂演示

在分配的 Linux 终端进入 `~/work`，按[现场演示手册](docs/现场演示.md)从 GitHub 克隆。首次带 `--public` 初始化会在新建的 `.env` 写入 `WEB_BIND=0.0.0.0` 和 `PUBLIC_IP`，默认 `WEB_PORT=8080`。已有配置会保留。若需切换旧项目，请先核对并修改这三项，再部署。这个模式会公开报告、CSV 和 Markdown 的内容，仅用于课程样例。云端须允许演示电脑访问这个 TCP 端口。

部署后用 Windows 浏览器打开终端打印的地址。核心六步使用 Bash 和 Docker，镜像和仓库就位后可以离线完成。Nginx 提供静态报表，数据库留在 Compose 内网。

六步完成后可在 Linux 终端执行 `./demo.sh --ai`，需要 Python 3.10+。在终端隐藏输入 DeepSeek 密钥，看到「DeepSeek 已连接」后再配对。空回车只会重新提示。没有密钥时用 `./demo.sh --offline` 演示拖拽。原来的 `./demo.sh` 仍支持回车跳过。重新打开同一根地址，把网页显示的六位配对码敲回终端。浏览器自动进入课堂演示台。每次配对限一个浏览器、45 分钟，配对码有效期 3 分钟。演示期间保持终端打开，任务结束后按 Ctrl+C 恢复静态首页。

课堂入口由同一 Nginx 经 Unix 套接字转发。仅配对的演示员可以对话、查看指标、拖拽和确认执行诊断、验收、巡检、报表、备份及临时库恢复。编排模板只存于本次演示进程，执行历史保存在本项目。在线执行会向 DeepSeek 发送问题、筛选条件、去掉查询串的路径、相关统计和备份编号等结果，密钥只在服务器进程中使用。课堂 HTTP 连接为明文，仅在受信网络与样例环境短时使用。管理员功能由独立的本机运维台提供。

### 一句话运行课堂工作流

打开「编排」，输入「展示一套完整的自动化运维全过程」，点一次「开始」。页面显示实际运行节点、检查结论和可下载的简报。默认只读。在线时 DeepSeek 读取用户原话和每一步的结果，自行选择工具、参数和结束时机。在线任务不会切换成本机检查清单。本机模式下遇到报表打不开会补查健康接口，找到 5xx 才按返回的路径查高峰小时。只要求核对数据库时可单独执行。新建备份和还原演练需要明确提出。

配对后想切到在线模式，可在保持演示台运行的 Linux 终端输入 `ai`，回车，等出现隐藏输入提示后再粘贴密钥。无需重新配对，原有配对时限不变。

定时也可以直接说。例如「二十秒后找出哪个页面服务器报错最多，再看它几点错得最多，顺手试试现在报表能不能打开」。倒计时期间可取消。输入「我要给老师演示这个能自动定时开始的工作流」会默认等 10 秒，在线时由 DeepSeek 自主选择本次演示的内容。

- **开始**使用已连接的 DeepSeek。每次由模型根据上一步结果选一个工具、填写参数，再由服务器校验并执行。比如先按页面统计，再拿返回的路径按小时查，最后实测本机网页。可以比较两个时段、查询最近告警和实时采样、核对入库数据和已有备份。点节点看原始统计，点「接着问」沿用上次问题和结论，点「下载简报」保存结果。
- **手动编排 → 生成计划**用于先确认再执行，可继续调整或进入编辑器拖动连线。要自己拖拽，清空输入框后点「Worker 库」。未接入模型时也能使用。

### 课堂 Worker 库

课堂有 27 个节点。22 个只读诊断和原有的巡检、报表、备份、临时库验证也供 DeepSeek 选择。发布验收只在手动流程中充当强制检查。管理员的重启、部署等动作不对课堂开放。

- 选「场景组合」可把一组节点拖进画布。试试「网页响应慢」或「数据库拥堵」。可删减、改参数、连线，点「校验流程 → 应用并返回 → 执行计划」。
- 在节点属性里可改检测页面、采样范围、5xx 上限、日志排行依据。响应时间取服务器本机五次请求的 HTTP 200 样本，不代表外网用户体验。流量对比只用演示进程已采集的数据。
- 观测节点成功表示读到了数据。5xx 超标、连接余量、死锁累计数等要看回执。把「发布验收」连到后续操作前面，健康接口、报表、CSV、Markdown 中任一未返回 HTTP 200，后续步骤都会跳过。
- 对账只核对当前 CSV 和数据库最新一天的请求总量及状态码分布。在线时模型能收到所选检查的主机指标、容器状态、数据库聚合值和接口状态，不会收到数据库会话 SQL 原文。
- 自动模式可以问「有人说网站变慢了，先量下速度，再看看是不是数据库在等锁。只检查，别改数据」。模型按结果选工具，场景组合仅供手动拖拽。

运行 `python3 tests/production_workers_check.py` 可验证参数限制、条件分支、数据口径和验收失败时的中止行为。已完成部署时，可从项目目录执行 `python3 tests/worker_smoke.py`，用真实服务检查 22 个只读节点及发布验收。测试会发送本机 HTTP 请求，不调用模型或保存任务历史。

自动模式每次最多执行八步，包含多次模型请求，会使用 API 额度。直接输入时，页面根据本次要求申请对应操作。展开「手动编排」可以自行勾选重建报表、新建备份和临时库验证。「按需备份」会同时勾选「仅在没有备份时新建」。服务器复查是否有备份，并限定验证编号的来源。追问不继承权限。模型不能直接运行 Shell、SQL 或访问自选地址。

输入「每十分钟做一遍全身体检」后点「开始」，立即跑一轮，以后每十分钟再跑。页面显示轮次和下次时间，点「停止重复」可取消后续轮次。离线时可直接跑项目巡检。接入 DeepSeek 后，其他目标也可按间隔执行，每轮根据新结果决定后续步骤。

服务器计时，最短间隔 10 秒。同一时间只保留一项预约，上一轮未结束时跳过重叠轮次。课堂演示最长 45 分钟，到期停止重复，不会改动系统 crontab。进程退出会取消等待中的预约。已配对的旧进程会提示保持编排页打开，下一次启动演示台后使用服务器计时。任务在服务器运行，刷新页面后可在执行历史查看。点「停止后续步骤」会等当前操作结束，不撤销已经完成的操作。离线查询使用项目的 data/logs/access.log，最大 128 MiB，时间以日志为准。网页检测从服务器本机发起，外部访问请用浏览器另行确认。

### 离线准备

从 [Releases](https://github.com/HayesShi/logops/releases/latest) 下载离线包，解压后在该目录执行以下命令。已克隆源码时只需导入镜像。使用 Makefile 需预装 GNU Make。

```bash
docker load -i nginx-base.tar.gz
docker load -i postgres-base.tar.gz
docker load -i baseline.tar.gz  # 仅体积对比用
git clone logops.bundle logops
cd logops
```

首次运行会生成 10 万行样例日志。打开部署命令打印的地址，默认是 `http://127.0.0.1:8080/report/`。端口在 `.env` 中配置。分析脚本也可以单独运行，运行后可直接打开 `out/index.html`。

## 报告怎么读

| 文件 | 用途 |
| --- | --- |
| `out/index.html` | 先看有效请求、独立 IP 和 5xx 比例。可按时段、URL 和状态码展开，错误日志页支持按日期、时段和响应码筛选 4xx、5xx 请求。禁用脚本时显示前 12 条 |
| `out/report.md` | 适合放进 Git 仓库或交验，包含完整 5xx 明细 |
| `out/summary.csv` | 可在 Excel 中打开，包含六类指标与完整明细。筛选 `metric` 列的 `error_5xx` 可单独查看 5xx 请求 |

统计范围为本次输入日志中的全部有效记录。独立 IP 按客户端 IP 去重，小时按日志内的本地时刻归组，状态码和 URL 的占比均以有效请求数为分母。无效日志行会单独计数。

## 项目结构

- 八个 Bash 脚本负责初始化、样例日志、分析、部署、巡检、归档恢复、自动核验和定时调度。
- `conf/` 包含 Nginx 配置和 cron 模板。`compose.yml` 定义服务、端口和只读挂载。
- `web/` 模块化保存报告、智能助手、事件中心与自动化运维界面。生成的 HTML 自带资源，断网也能打开。
- `assistant.py` 提供本机运维 API 与角色权限，`automation.py` 负责任务依赖与故障恢复。Shell 动作仍由现有脚本执行。workflows.py 负责工作流图校验，database.py 提供只读数据库查询。
- `data/logs/` 保存输入，`out/` 保存生成结果。设计与验收过程见[设计报告](docs/设计报告.md)。

## 日常核验

| 命令 | 用途 |
| --- | --- |
| `make verify` | 在临时目录生成十万行日志，独立核验三项总数、288 个时段、压缩文件、损坏输入和空日志。无需启动容器 |
| `make metrics` | 检查两个容器、宿主端口、四个 HTTP 地址和数据库读数，成功时打印巡检指标 |
| `make schedules` | 按当前仓库路径预览 cron 配置，不会改写系统任务 |

报表超过 26 小时未更新即告警。可在 `.env` 调整 `REPORT_MAX_AGE_HOURS`。失败返回 1，详情在 `out/alert.log`。巡检指标写到 `.logops/check.prom`，包括巡检和 HTTP 结果、报告年龄、上次巡检时间、磁盘和内存使用率。使用 Prometheus 时可配置有读取权限的 node_exporter textfile collector。项目不另开监控端口。

分析器也接受 `--log access.log.gz`，按流解压。损坏的压缩输入不会替换已有文件。部署和每日任务在私有临时目录生成报告，写入 PostgreSQL 成功后依次替换 Markdown、CSV 和首页。`make report` 只重算文件，`./ops.sh publish` 同时更新当天数据库快照。

## 五项选做

| 功能 | 现场操作 | 查看结果 |
| --- | --- | --- |
| 多阶段构建 | `make compare` | 比较同配置的 Debian 与 Alpine Web 镜像，后者必须小于 100 MB |
| 七天轮转 | `make rotate` | `ls -R .logops/history`，按日期查看 Web、数据库日志和报告 |
| 全库恢复 | `make backup && make restore` | `tail -1 .logops/restore.log` 显示临时库行数、全表 SHA-256 与 PASS |
| 静态看板 | `make report` | 打开 `out/index.html`，点柱子或按左右键切换小时，按时间、状态码和路径查找错误明细 |
| Makefile | `make build`、`make up`、`make check`、`make report` | 分别构建、初始化并部署、巡检、重新生成三份文件 |

`./ops.sh sync` 把当前 CSV 写入数据库，同日重跑在事务内替换当天快照。`make backup` 将 logops 全库保存到 `.logops/backups/`。`make restore` 先检查备份文件，再还原到独立临时库，比对排序后的全部业务数据，最后删除临时库。原库持续可用。备份单独保留，不随日报删除。

## 验收演示

现场按[八分钟演示顺序](docs/现场演示.md)操作，先完成课程六项验收，再展示自动化运维。

1. 克隆仓库，运行 `git log --oneline`，查看提交记录。
2. 连续执行两次 `./init.sh`，确认第二次跳过已有配置和日志。
3. 执行下面的分析和核对命令，对照报告首页的三个核心数值。
4. 执行 `./deploy.sh`，查看 `docker compose ps`，再打开部署地址。
5. 执行 `docker compose stop web`，运行 `./check.sh` 并核对退出码 1 和 `out/alert.log`。再用 `./deploy.sh` 恢复服务。
6. 执行 `docker inspect -f '{{json .Mounts}}' $(docker compose ps -q web db)`，查看 Web 只读挂载和数据库命名卷。重启后再打开看板并执行恢复演练。不要执行 `docker compose down -v`，它会删除数据库卷。

```bash
./analyze.sh --log data/logs/access.log --top 10 --out out
wc -l < data/logs/access.log
awk '{print $1}' data/logs/access.log | sort -u | wc -l
awk '$9 ~ /^5[0-9][0-9]$/ {n++} END {print n+0}' data/logs/access.log
```

## 设计取舍

分析和巡检独立成脚本，便于分别调度和核对。Nginx 只发布静态文件，PostgreSQL 只在内部网络保存历史数据。Compose 等数据库健康后启动 Web。日志、报告和数据库卷独立保存，重建容器后仍可读取。巡检按课设要求在磁盘超过 80% 或内存超过 90% 时告警。

## 定时任务

`conf/logops.crontab` 提供每天 01:00 生成报告和每五分钟巡检。运行 `make schedules` 预览带绝对路径的配置，部署后执行 `make schedule-install` 将两条任务加入当前用户的 crontab。重复运行不重复添加，`make schedule-remove` 仅移除与本目录模板完全一致的两条任务。请在移动目录之前移除。系统需要运行 cron，使用标准 PATH 的定时任务须能访问 Docker 与 Compose。

每天执行的 `./ops.sh daily` 生成报告、入库并归档。保留今天和前六个自然日，重复执行合并前一天及今天可读取的容器日志。Docker 自身的 json-file 缓冲另按每容器 3 × 10 MB 限制。日志量大时，在轮转前已被 Docker 丢弃的内容无法补回。原始输入不参与清理。

## 看板与运维台

概览按日志本地时刻跨日合并。柱高为请求数，蓝、黄、红分别表示其他响应、4xx 和 5xx。可切换 5 分钟、15 分钟和 1 小时。点柱子锁定，左右按钮移动一个时段，Esc 解锁。点右侧记录数查看相应时段的错误明细，可再按日期拆分。路径表的 5xx 率以该路径的请求数为分母。

按 Ctrl+K 快速查找页面、路径或状态码，输入 12:00 503 直接定位时段和错误码。点击「智能助手」打开对话。输入「打开十二点的 5xx」，再输入「其中只看 503」，可在保留小时的情况下查看筛选结果。点击状态码或路径也能进入错误日志。网页使用 [Papa Parse](https://github.com/mholt/PapaParse) 解析嵌入的错误记录并生成筛选后的 CSV。HTML 含完整 4xx 和 5xx 明细，包括客户端 IP 与路径。标准 CSV 和 Markdown 保留完整 5xx 明细。对外分享统计数字时可选「仅汇总 CSV」，不含 IP、路径或逐条记录。

常见问题根据当前报表在浏览器本地计算。已连接 DeepSeek 时，开放问题可由模型返回站内目标，前端只接受预设页面。助手用 [markdown-it](https://github.com/markdown-it/markdown-it) 渲染回答，禁用原始 HTML、外链和图片加载，用 [KaTeX](https://github.com/KaTeX/KaTeX) 转换公式。任务执行与页面跳转分开处理。

开源资源保存在 web/vendor，生成报告时连同许可证嵌入 HTML。使用 [Anime.js 3.2.2](https://github.com/juliangarnier/anime) 处理面板过渡，[uPlot 1.6.31](https://github.com/leeoniya/uPlot) 绘制时间序列，[Lucide 0.468.0](https://github.com/lucide-icons/lucide) 提供图标。[许可文本](web/vendor/LICENSES.txt) 随源码分发。首页 Canvas 柱图采用 AWK 统计的 288 组原始计数，较长时段由相邻组相加得到。

云端课堂入口使用上面的 `./demo.sh`。在 Linux 本机使用管理员功能时，在已部署的仓库运行 `python3 assistant.py`。同一目录每次只运行一个运维台。实时负载来自 Linux 主机，主看板来自本次分析的文件。历史快照按日期归档，有几天就显示几天。

## 自动化运维

部署后执行 `python3 assistant.py`，用打印的管理员地址打开运维台，选择「运维 → 自动化运维」。

- **Web 自动恢复**：管理员手工开启。连续两次采样确认既有 Web 容器退出或不健康、数据库健康且主机资源满足条件后，尝试启动或重启 Web，等待健康并重新执行 `check.sh`。每次连续故障只尝试一次，跨故障有 60 秒冷却；恢复失败需人工处理。恢复开关随进程重启关闭，不自动启动数据库、不创建或删除卷。
- **任务编排**：可以输入“给数据留一份，试试能不能找回来，别影响现在用的”，再补充“只保留备份”或“去掉最后一步”。连接 DeepSeek 时，模型会收到本次描述、可选动作、上次计划的动作和 Web、数据库状态。需求不清时会追问，离线时按本机规则规划。手动模式先点「生成计划」核对影响，再点「执行计划」。计划五分钟内有效，更新后旧计划失效。失败时跳过剩余步骤，恢复演练使用本次备份的编号，在临时库校验指标表。
- **可视工作流**：生成计划后点击「编辑工作流」，自由拖动节点，从 Worker 库添加动作，通过输入、输出端建立依赖。可以保存自定义 Worker（一个或多个已有动作的组合）与工作流模板。校验流程时补齐必要的工程依赖，拒绝环路和超出动作库的操作；应用后在运维页确认执行。
- **数据库浏览**：事件中心的「数据库」显示 PostgreSQL 版本、库和表的大小、历史批次、字段结构、按日期与指标分页查询及备份恢复记录。管理员和运维员可用，查询为只读事务。
- **执行证据**：统一显示等待、执行中、成功、失败和跳过；近期任务记录保存在 `.logops/station.json`。普通访客不能执行操作，自动恢复与任务执行共享运维锁。

独立测试执行 python3 tests/automation_check.py 与 python3 tests/visual_workflow_check.py，覆盖动作边界、图依赖、归档标识、故障确认、恢复失败分支、数据库只读查询和参数校验。

## 事件中心

在概览点「事件中心」，选择具体日志日期或「模拟演练」。按住图表拖动框选，单击定位，播放键按采样点推进。蓝柱为请求数，橙柱为 5xx 率。跨日合并仅用于观察时段分布，故障次序应以单日记录为准。选择「定位该时段 5xx」查看内置报表的原始明细。复盘可导出为 Markdown。

- 将 Nginx Combined 日志或 gzip 拖到页面，按日期在浏览器内统计。文件上限 32 MiB、解压后最多 6400 万字符、最多 366 天，仅保留分组计数。刷新页面清除。历史对比按选定日期及其前一日、近七日及前七日计算，缺天不显示涨跌幅。内置日志按最近 31 个日志日期读取。
- 回放对照 5xx 比例阈值，并标记请求量达到前六个时段均值两倍且至少 10 次的区间。模拟演练使用固定 10% 阈值，不写入真实告警。AI 诊断单独点击触发，仅发出三项计数和时间桶个数。诊断建议需核实。
- 启动本机助手后每约 5 秒采样 Web 的 Docker 日志和主机用量。时间图保留 720 组，日志列表最近 50 条，每轮最多读取一万行。样本重启清空。规则页的阈值只用于事件中心，达到阈值触发告警，确认和处理由人操作，指标恢复后自动关闭。无请求时无法判断错误率。最近 200 条告警和 500 条审计保存在 `.logops/station.json`。
- 管理员在成员页创建或撤销同机访问地址。运维员能处理告警和执行限定的快捷任务，访客仅能读取看板和日志。访问地址相当于凭证，有效期八小时或至服务重启。管理员地址不要分享。此方案限单机、单实例，未提供企业账号系统。

## 实现参考

- 报告采用总览、小时分布、URL 和状态码的阅读顺序，参考 [GoAccess](https://github.com/allinurl/goaccess)。
- 自动化运维的节点流程、节点回执和服务状态组织参考 [Argo Workflows](https://github.com/argoproj/argo-workflows)、[Rundeck](https://docs.rundeck.com/docs/manual/07-executions.html) 与 [Grafana Alerting](https://grafana.com/docs/grafana/latest/alerting/monitor-status/view-alert-state/)。节点库与连线交互参考 [Node-RED 编辑器](https://nodered.org/docs/user-guide/editor/)；数据库浏览参考 [pgAdmin](https://www.pgadmin.org/docs/pgadmin4/latest/editgrid.html)。图标使用本地 Lucide 资源。
- Compose 配置与运行文档的组织参考 [Docker Awesome Compose](https://github.com/docker/awesome-compose)。镜像使用 [NGINX Unprivileged](https://github.com/nginx/docker-nginx-unprivileged)。

## 公文报告

打开「报告中心」，选择访问流量、异常响应或日志核验。主送、署名、成文日期可改。默认采用项目内部无印章报告稿，中文正文和附件在前，英文译文和附件在后。图表只放在附件内。按日志原始小时跨日统计，时段不代表一次连续事故。没有分母时占比记为长横线。

- 点击 LaTeX 下载独立源文件。在空目录用 `xelatex -no-shell-escape 文件名.tex` 编译。文档会在同目录生成配套文档类。需要 memoir、ctex、xeCJK、fontspec、booktabs、tabularx。正文和附件分别起页，页码连续。
- 点击 HTML 下载独立预览。打印选 A4，缩放 100%，关闭浏览器页眉页脚。正式排版以 XeLaTeX 为准。
- 本机运维台可在「API 设置」连接 DeepSeek。点「AI 分析」只请求中英文核查建议，不执行运维任务。服务会发送问题、日志汇总、近七天汇总、主机资源使用量和容器状态。报告数字由本地汇总计算。建议只留在当前页，刷新前请先导出并人工复核。静态版不接收密钥。

### 格式与来源

中文稿参照 [GB/T 9704—2012](https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=F3CC9BEF482524C895FDA7A08BB4A70E) 第 5、7 章。采用 A4、上 37 mm、左 28 mm、版心 156 × 225 mm，按每面 22 行、每行 28 字设计。标题二号，正文三号仿宋，一级标题黑体，页码四号，奇偶页分列。英文是项目提供的译文。主送、落款、日期须由出稿人核实。无真实签发信息时不生成版头、印章、发文字号或印发版记。

[web/gongwen.tex](web/gongwen.tex) 改编自 [CTAN gbt9704 0.1.4](https://ctan.org/pkg/gbt9704) 的 gbt9704.cls，按 [LPPL 1.3c](https://www.latex-project.org/lppl/lppl-1-3c/) 发布，原始文件 SHA-256 记录在源码首部。[上游仓库](https://github.com/songwupei/gbt9704-latex)。保留 memoir、ctex 与主送、附件等组件，移除表情、财务和红头依赖，调整字距、版心、标题、落款和奇偶页码，另名发行。未嵌入字体文件。优先用已授权安装的方正小标宋简体，缺失时标题回退至华文中宋或 Fandol 宋体，并在编译日志提示。缺少仿宋时采用 Fandol 仿宋。替代字体样张仅供校阅。

指标口径参考 [Google SRE](https://sre.google/sre-book/monitoring-distributed-systems/)、[RFC 9110 §15.6](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6) 和[英国政府数据质量框架](https://www.gov.uk/government/publications/the-government-data-quality-framework/the-government-data-quality-framework)中的有效性、一致性维度。六项核验为项目自定，不代表外部认证。

## 分工表

| 姓名 | 学号 | 角色 | 负责模块 |
| --- | --- | --- | --- |
| | | | |
| | | | |
| | | | |
| | | | |
