# boss-auto-apply

BOSS 直聘本地自动求职助手。自动筛选岗位、发送招呼语、监听 HR 未读消息、用 AI 生成回复、按策略发送在线简历，并记录状态和日志。

## 日常入口

```bat
start.bat                    :: 唯一日常入口：先效率投递，再慢速 AI 回复 HR
BOSS Local Worker Agent.bat :: Windows 用户双击启动本机执行器（127.0.0.1:8790）
start_local_worker.bat       :: 启动本机执行器（127.0.0.1:8790），Docker/SaaS 页面启动真实任务前先运行
start_local_worker.command   :: macOS 启动本机执行器（127.0.0.1:8790）
build_macos_worker_app.command :: 构建 BOSS Local Worker Agent.app，macOS 用户双击启动本机执行器
run_dashboard.bat            :: 打开自动回复控制台 http://127.0.0.1:8765（Windows）
run_dashboard.command        :: 打开自动回复控制台 http://127.0.0.1:8765（macOS）
run_monitor_gui.bat          :: 打开桌面可视化监视窗口
sync_storage.bat             :: 把现有 CSV/JSON 运行数据同步到 SQLite
status.bat                   :: 查看当前阶段、岗位、进度
watch_apply_log.bat          :: 实时查看 data/run.log
stop_apply.bat               :: 停止运行中的 Python 自动化进程
```

公网 SaaS 页面正式用户路径优先使用本机执行器。Windows 用户先双击 `BOSS Local Worker Agent.bat`，macOS 用户先双击 `BOSS Local Worker Agent.app`，保持本机 worker 运行；之后网站点击“启动任务”会调用 `http://127.0.0.1:8790/run-task`，由本机 Python 自动化连接 BOSS 登录态、扫描岗位并点击沟通。

macOS 推荐使用 `BOSS Local Worker Agent.app`：先运行 `build_macos_worker_app.command` 生成 App，用户之后只要双击 `BOSS Local Worker Agent.app` 即可启动本机 worker。

浏览器扩展 Agent 最小安装方式：

1. 打开 Chrome 扩展管理页 `chrome://extensions/`
2. 打开“开发者模式”
3. 选择“加载已解压的扩展程序”
4. 选择目录 `boss-auto-apply/browser_agent`

加载后，公网工作台也可以调用浏览器扩展 Agent 做画像生成和 BOSS 任务执行。扩展现在是备用方案；普通用户优先使用 Windows 的 `BOSS Local Worker Agent.bat` 或 macOS 的 `BOSS Local Worker Agent.app`。

内部兜底自检：

```bat
BOSS Local Worker Agent.bat
curl http://127.0.0.1:8790/health
```

## 前端（web/）

两个界面共用同一套 React + Vite 构建产物，由两个 Python 服务分别托管：

| 页面 | 服务 | 入口 |
| --- | --- | --- |
| 投递工作台 | `saas_api.py`（8787） | `http://127.0.0.1:8787/app` → `web/dist/index.html` |
| 自动回复控制台 | `dashboard.py`（8765） | `http://127.0.0.1:8765/` → `web/dist/console.html` |

构建与本地开发：

```bash
cd web
npm install
npm run build     # 产出 web/dist，两个 Python 服务直接读取
npm run dev       # 开发模式，/api 代理到 127.0.0.1:8787
```

`web/dist` 未构建时，8787 会回退到旧的 `saas_web/` 静态页，8765 会显示一行构建提示，两个服务都不会因此启动失败。

动效与组件约定：入场与标题动画走 GSAP（`SplitText` / `AnimatedContent`），鼠标跟随高光走 `SpotlightCard`，背景走 WebGL `Aurora`。这几个组件改编自 React Bits（MIT + Commons Clause, David Haz），都遵守 `prefers-reduced-motion`。KPI 数字直接渲染接口值，不做数字滚动——看板上的数字必须和同一屏的队列计数完全一致。

## SaaS MVP 后端

第一阶段后端入口按 `docs/boss_saas_mvp_prd_architecture.md` 的“开发拆分”实现，先覆盖注册登录、简历上传/文本录入、画像草稿和后台用户/日志查询。
第二阶段已补充画像确认、BOSS 账号记录和投递任务草稿创建。
第三阶段已补 Worker 后端骨架：BOSS 登录会话准备、任务启动、dry-run 岗位扫描、真实 BOSS 只读扫描和岗位快照查询。真实扫描只保存岗位快照，不执行投递。
第四阶段已迁移本地 `jd_matcher.py` 规则到 SaaS API，支持岗位评分、确认投递记录和投递记录查询。
第五阶段已接入本地 `reply_engine.py` / `reply_guard.py`，支持会话消息、回复建议、风险分级和中高风险待确认。
第六阶段补充基础监控接口：任务状态控制、进度、事件、浏览器会话和风险事件列表。

```bat
pip install -r requirements.txt
python -m uvicorn saas_api:app --host 127.0.0.1 --port 8787 --reload
```

浏览器访问：

```text
http://127.0.0.1:8787/app
```

Docker 启动：

```bash
cd boss-auto-apply
docker compose up --build -d
```

容器会暴露 `http://127.0.0.1:8787/app`。Docker Compose 默认启动独立 Postgres 服务，SaaS 数据写入 `boss_postgres_data`，上传文件和本地日志仍保存在 `boss_saas_data`。镜像默认只适合 SaaS API、静态前端、简历解析和 dry-run 流程；真实 BOSS 浏览器扫描仍建议在宿主机运行，因为容器内没有宿主 Chrome profile 和扫码登录态。
如果需要长期公网预览，可以在 `docker-compose.yml` 设置 `BOSS_PUBLIC_AUTH_USER` 和 `BOSS_PUBLIC_AUTH_PASSWORD`，给整个站加 Basic Auth；不设置时默认不启用这层认证。

DataGrip 连接 Docker Postgres（用户名/密码取自 `.env` 里的 `BOSS_POSTGRES_*`，未设置时使用 `docker-compose.yml` 中的本地默认值）：

```text
Host: 127.0.0.1
Port: 54329
Database: boss_saas
User: boss
Password: 见 BOSS_POSTGRES_PASSWORD
Schema: public
```

可用接口：

```text
POST /api/auth/register
POST /api/auth/login
GET  /api/auth/me
POST /api/resumes/upload
POST /api/resumes/text
GET  /api/resumes
GET  /api/resumes/{id}
POST /api/resumes/{id}/parse
POST /api/profiles
GET  /api/profiles
POST /api/profiles/{id}/confirm
POST /api/boss-accounts
GET  /api/boss-accounts
POST /api/boss-accounts/{id}/login-session
GET  /api/boss-accounts/{id}/login-status
POST /api/delivery-tasks
GET  /api/delivery-tasks
POST /api/delivery-tasks/{id}/start
POST /api/delivery-tasks/{id}/pause
POST /api/delivery-tasks/{id}/resume
POST /api/delivery-tasks/{id}/cancel
GET  /api/delivery-tasks/{id}/progress
GET  /api/delivery-tasks/{id}/events
POST /api/delivery-tasks/{id}/scan
GET  /api/delivery-tasks/{id}/jobs
POST /api/jobs/{id}/match
POST /api/jobs/{id}/confirm-apply
GET  /api/delivery-tasks/{id}/delivery-records
POST /api/messages/threads
POST /api/messages/threads/{id}/messages
GET  /api/messages/threads
POST /api/messages/threads/{id}/reply-suggestions
GET  /api/reply-suggestions
GET  /api/admin/users
GET  /api/admin/tasks
GET  /api/admin/browser-sessions
GET  /api/admin/risk-events
GET  /api/admin/operation-logs
```

`start.bat` 默认投 5 个岗位，然后每 180 秒轮询一次未读 HR 消息并自动回复。可传参数：

```bat
start.bat             :: 投 5 个，180 秒慢轮询，永久运行
start.bat 10 300 0    :: 投 10 个，300 秒慢轮询，永久运行
start.bat --check     :: 只做语法检查和 doctor，不启动投递
```

旧启动脚本已删除，避免误点。需要运行就用 `start.bat`，需要看状态就用 `status.bat` / `watch_apply_log.bat`。

## AI 聊天

默认入口会启用：

```bat
BOSS_AI_REPLY=1
BOSS_AI_PROVIDER=qwen
BOSS_QWEN_MODEL=qwen3.6-plus
BOSS_RAG_ENABLE=1
```

真实 key 放在被 git 忽略的 `.env.local.ps1`：

```powershell
$env:BOSS_AI_PROVIDER = "qwen"
$env:BOSS_QWEN_BASE_URL = "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"
$env:BOSS_QWEN_MODEL = "qwen3.6-plus"
$env:BOSS_QWEN_API_KEY = "你的key"
```

AI 调用日志写入 `data/ai_calls.jsonl`，包含 provider、model、purpose、耗时和回复文本，不记录 API key。

千问不可用时，聊天回复、岗位二次判断和意图分类会回落到本机 Codex CLI。可选配置：

```powershell
$env:BOSS_CODEX_BIN = "codex"
$env:BOSS_CODEX_PROFILE = "gpt"
$env:BOSS_CODEX_MODEL = "gpt-5.5"
```

AI 回复发送前会经过本地校验：

- 过长回复会截断到适合 BOSS 聊天的长度。
- 禁止出现“我是AI/作为AI”等暴露自动化的文本。
- 薪资、到岗、联系方式、简历类回复会去掉无意义反问。
- 命中风险文本时会使用本地兜底话术。

## 简历策略

- 默认只发送 BOSS 在线简历。
- 附件 PDF 上传默认关闭，只有显式设置 `BOSS_ALLOW_UPLOAD_RESUME=1` 才允许。
- HR 有新消息时，聊天监听会自动回复；如果该会话还没有记录简历已发送，会追加在线简历动作。
- 已记录 `confirmed_in_chat`、`sent_by_sweep`、`sent_by_chat_action` 的会话不会重复发简历。

## 自检

```bat
python main.py --doctor
python doctor.py --json
```

自检会检查 Python、DrissionPage、`config.yaml`、Chrome profile、debug port、AI provider 配置、关键状态文件。

## 看板

```bat
run_dashboard.bat
```

浏览器打开 `http://127.0.0.1:8765`，可以看当前状态、今日投递、HR 待办、最近 AI 调用和面试记录。看板也提供本地操作按钮：

```text
开始 start.bat
停止 stop_apply.bat
```

为了避免误启动多个自动化进程，`start.bat` 会创建 `data/run.lock`。如果已有任务在跑，会直接拒绝重复启动。`stop_apply.bat` 会停止进程并释放锁。

## 数据层

当前不替换运行中的 JSON/CSV，只提供增量同步层：

```bat
sync_storage.bat
```

本地脚本默认输出 SQLite 数据库 `data/boss_data.db`，已加入 `.gitignore`。Docker 模式设置了 `BOSS_DATABASE_URL`，SaaS API 会改写入 Postgres，方便用 DataGrip 实时查询。

## 常用命令

```bat
python main.py --login
python main.py --run --limit 5
python main.py --chat-watch --interval 180 --rounds 0
python main.py --resume-sweep-dry --limit 50
python main.py --report
```

## 安全边界

不要提交以下内容：

- `.env.local.ps1`
- `config.yaml`
- `data/chrome_profile*`
- `data/cookies*.json`
- `data/dom_dumps/`
- `data/*.log`
- `data/ai_calls.jsonl`
- `data/boss_data.db*`
- `logs/`

提交前先看：

```bat
git status --short
git diff --stat
```
