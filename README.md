# Logops 日志分析服务

Logops 用 Bash 分析 Nginx Combined 访问日志，生成浏览器报告、Markdown 和 CSV。Nginx 在本机发布报告，PostgreSQL 按运行日期保存指标。

## 快速开始

适用环境为 Ubuntu 22.04、Docker 24 和 Compose v2。当前用户需能运行 `docker ps`。

在离线包目录预先导入镜像，进入新克隆的目录再执行下面三条命令。演示 Makefile 需预装 GNU Make。已有项目升级时请把 `.env.example` 新增字段补入原 `.env`，保留旧密码。

```bash
docker load -i nginx-base.tar.gz
docker load -i postgres-base.tar.gz
docker load -i baseline.tar.gz  # 仅体积对比用
git clone logops.bundle logops
cd logops
```

```bash
./init.sh
./deploy.sh
./check.sh
```

首次运行会生成 10 万行样例日志。打开部署命令打印的地址，默认是 `http://127.0.0.1:8080/report/`。端口在 `.env` 中配置。分析脚本也可以单独运行，运行后可直接打开 `out/index.html`。

## 公文报告

打开「报告中心」，选择访问流量、异常响应或日志核验。主送、署名、成文日期可改。默认采用项目内部无印章报告稿，中文正文和附件在前，英文译文和附件在后。图表只放在附件内。按日志原始小时跨日统计，时段不代表一次连续事故。没有分母时占比记为长横线。

- 点击 LaTeX 下载独立源文件。在空目录用 `xelatex -no-shell-escape 文件名.tex` 编译。文档会在同目录生成配套文档类。需要 memoir、ctex、xeCJK、fontspec、booktabs、tabularx。正文和附件分别起页，页码连续。
- 点击 HTML 下载独立预览。打印选 A4，缩放 100%，关闭浏览器页眉页脚。正式排版以 XeLaTeX 为准。
- 本机运维台可在「API 设置」连接 DeepSeek。点「AI 分析」只请求中英文核查建议，不执行运维任务。服务会发送问题、日志汇总、近七天汇总、主机资源使用量和容器状态。报告数字由本地汇总计算。建议只留在当前页，刷新前请先导出并人工复核。静态版不接收密钥。

### 格式与来源

中文稿参照 [GB/T 9704—2012](https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=F3CC9BEF482524C895FDA7A08BB4A70E) 第 5、7 章。采用 A4、上 37 mm、左 28 mm、版心 156 × 225 mm，按每面 22 行、每行 28 字设计。标题二号，正文三号仿宋，一级标题黑体，页码四号，奇偶页分列。英文是项目提供的译文。主送、落款、日期须由出稿人核实。无真实签发信息时不生成版头、印章、发文字号或印发版记。

[web/gongwen.tex](web/gongwen.tex) 改编自 [CTAN gbt9704 0.1.4](https://ctan.org/pkg/gbt9704) 的 gbt9704.cls，按 [LPPL 1.3c](https://www.latex-project.org/lppl/lppl-1-3c/) 发布，原始文件 SHA-256 记录在源码首部。[上游仓库](https://github.com/songwupei/gbt9704-latex)。保留 memoir、ctex 与主送、附件等组件，移除表情、财务和红头依赖，调整字距、版心、标题、落款和奇偶页码，另名发行。未嵌入字体文件。优先用已授权安装的方正小标宋简体，缺失时标题回退至华文中宋或 Fandol 宋体，并在编译日志提示。缺少仿宋时采用 Fandol 仿宋。替代字体样张仅供校阅。

指标口径参考 [Google SRE](https://sre.google/sre-book/monitoring-distributed-systems/)、[RFC 9110 §15.6](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6) 和[英国政府数据质量框架](https://www.gov.uk/government/publications/the-government-data-quality-framework/the-government-data-quality-framework)中的有效性、一致性维度。六项核验为项目自定，不代表外部认证。

## 报告怎么读

| 文件 | 用途 |
| --- | --- |
| `out/index.html` | 先看有效请求、独立 IP 和 5xx 比例。下一屏按小时、URL 和状态码展开，错误日志页可筛选全部 5xx 请求。禁用脚本时显示前 12 条 |
| `out/report.md` | 适合放进 Git 仓库或交验，包含完整 5xx 明细 |
| `out/summary.csv` | 可在 Excel 中打开，包含六类指标与完整明细。筛选 `metric` 列的 `error_5xx` 可单独查看 5xx 请求 |

统计范围为本次输入日志中的全部有效记录。独立 IP 按客户端 IP 去重，小时按日志内的本地时刻归组，状态码和 URL 的占比均以有效请求数为分母。无效日志行会单独计数。

## 项目结构

- 六个 Bash 脚本负责初始化、样例日志、分析、部署、巡检与归档恢复。
- `conf/` 包含 Nginx 配置和 cron 模板。`compose.yml` 定义服务、端口和只读挂载。
- `web/` 单独保存 HTML 渲染和样式。生成的 HTML 自带样式，断网也能打开。
- `data/logs/` 保存输入，`out/` 保存生成结果。设计与验收过程见[设计报告](docs/设计报告.md)。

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

`conf/logops.crontab` 提供每天 01:00 生成报告和每五分钟巡检。将其中的 `/opt/logops` 替换为本项目的绝对路径，再把任务加入具备 Docker 权限的用户的 `crontab`。

每天执行的 `./ops.sh daily` 生成报告、入库并归档。保留今天和前六个自然日，重复执行合并前一天及今天可读取的容器日志。Docker 自身的 json-file 缓冲另按每容器 3 × 10 MB 限制。日志量大时，在轮转前已被 Docker 丢弃的内容无法补回。原始输入不参与清理。

## 看板与运维台

总览按日志原始小时合并不同日期的请求，曲线标记 24 个整点分组。切换全部、5xx、4xx 后纵轴按所选序列调整。指向曲线查看时段构成，点击锁定，再点一次或按 Esc 解除。右侧占比的分母是该小时全部请求。独立 IP 按整批日志去重，小时小图则按时段去重。点击「趋势分析」可对照同轴的请求与 5xx 数量。

按 Ctrl+K 快速查找页面、路径或状态码，输入 12:00 503 直接定位时段和错误码。点击「智能助手」打开对话。输入「打开十二点的 5xx」，再输入「其中只看 503」，可在保留小时的情况下查看筛选结果。点击状态码或路径也能进入错误日志。网页使用 [Papa Parse](https://github.com/mholt/PapaParse) 解析嵌入的错误记录并生成筛选后的 CSV。HTML 现在含完整 5xx 请求明细，包括客户端 IP 与路径，使用真实数据时请限制文件分发范围。

常见问题根据当前报表在浏览器本地计算。已连接 DeepSeek 时，开放问题可由模型返回站内目标，前端只接受预设页面。助手用 [markdown-it](https://github.com/markdown-it/markdown-it) 渲染回答，禁用原始 HTML、外链和图片加载，用 [KaTeX](https://github.com/KaTeX/KaTeX) 转换公式。任务执行与页面跳转分开处理。

开源资源保存在 web/vendor，生成报告时连同许可证嵌入 HTML。使用 [Anime.js 3.2.2](https://github.com/juliangarnier/anime) 处理面板过渡，[uPlot 1.6.31](https://github.com/leeoniya/uPlot) 绘制时间序列，[Lucide 0.468.0](https://github.com/lucide-icons/lucide) 提供图标。[许可文本](web/vendor/LICENSES.txt) 随源码分发。首页主图使用 Canvas，折线间采用保形插值，读数来自日志的逐小时统计。

运行随交付包单独提供的 Python 选装助手才有「运维」入口。实时负载来自 Linux 主机，主看板来自本次分析的文件。历史快照按日期归档，有几天就显示几天。操作方法见交付目录的离线运行说明。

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
