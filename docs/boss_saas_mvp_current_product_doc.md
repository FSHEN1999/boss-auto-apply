# BOSS 自动化 SaaS MVP 当前已满足需求产品文档

更新时间：2026-05-22  
适用范围：`boss-auto-apply` SaaS MVP 当前代码实现与本机 Worker 方案

## 1. 产品定位

BOSS 自动化 SaaS MVP 是一个面向求职用户的投递任务工作台。当前版本的核心目标是把本地 `boss-auto-apply` 自动投递能力包装成一个可登录、可配置、可启动本机执行器的 SaaS 形态，让用户完成：

```text
登录工作台
-> 录入或上传简历
-> 生成候选人画像
-> 设置投递目标
-> 绑定 BOSS 账号
-> 启动本机 Worker 执行真实 BOSS 任务
-> 回传任务进度和成功投递记录
```

当前 MVP 的实现重心不是完整商业平台，而是先跑通“在线配置 + 本机安全执行 + 结果回传”的闭环。真实 BOSS 登录态和点击投递动作主要由用户本机的 Local Worker 执行，SaaS 后端负责账号、画像、任务、进度、记录和风险事件。

## 2. 当前产品形态

### 2.1 SaaS Web 工作台

访问入口：

```text
http://127.0.0.1:8787/app
```

当前前端是静态工作台页面，已实现以下主路径：

1. 登录 / 注册。
2. 粘贴简历文本并生成画像。
3. 上传简历文件并生成画像。
4. 设置城市、期望薪资、目标投递数。
5. 创建 BOSS 账号记录。
6. 创建投递任务。
7. 准备 BOSS 登录会话。
8. 检测本机 Local Worker。
9. 启动任务并把任务参数交给本机 Worker。
10. 展示任务状态、成功投递岗位和沟通内容。
11. 配置本机 Agent 的模型地址、模型名和 API Key。

### 2.2 SaaS API 后端

后端使用 FastAPI + SQLite，已提供用户、简历、画像、BOSS 账号、投递任务、岗位快照、匹配结果、投递记录、消息回复建议、风险事件和后台监控接口。

后端启动命令：

```bash
cd boss-auto-apply
python -m uvicorn saas_api:app --host 127.0.0.1 --port 8787 --reload
```

### 2.3 本机 Local Worker

本机 Worker 运行在：

```text
http://127.0.0.1:8790
```

当前定位是让真实 BOSS 登录态、Chrome Profile、扫码登录和真实点击行为留在用户本机，降低 SaaS 服务端直接托管用户 BOSS Cookie 的风险。

用户路径：

1. 先启动 `BOSS Local Worker Agent.bat`、`start_local_worker.bat`、`start_local_worker.command` 或 macOS App。
2. 在工作台完成简历、画像和任务配置。
3. 点击扫码登录 BOSS，在本机受控浏览器里完成登录。
4. 点击启动任务，SaaS 页面调用本机 Worker 的 `/run-task`。
5. 本机 Worker 调用本地自动化主流程，执行搜索、筛选、沟通投递。
6. Worker 将任务完成状态、进度和成功投递记录回传 SaaS。

### 2.4 浏览器扩展 Agent

项目已提供 Chrome Extension 备用方案，目录为 `browser_agent`。当前能力包括：

1. 存储浏览器 Agent 配置。
2. 调用 OpenAI-compatible 模型生成画像。
3. 在 BOSS 页面侧执行搜索、扫描和点击沟通。
4. 向 SaaS 后端回传 heartbeat 和任务完成结果。

当前普通用户优先使用 Local Worker；浏览器扩展属于备用执行通道。

## 3. 已满足的核心需求

### 3.1 用户账号

已满足：

1. 用户注册。
2. 用户登录。
3. Token 会话。
4. 当前用户信息查询。
5. 受保护接口需要登录。
6. 重复邮箱注册返回冲突。
7. 用户之间的数据隔离，跨用户访问任务返回不存在。

对应能力：

```text
POST /api/auth/register
POST /api/auth/login
GET  /api/auth/me
```

### 3.2 简历录入与解析

已满足：

1. 支持粘贴文本简历。
2. 支持上传 `.txt`、`.md`、文本型 `.pdf`、`.docx`。
3. 支持旧 `.doc` 容错处理。
4. 简历解析后生成 `profile_suggestion`。
5. 画像生成优先尝试 AI，失败时回落到规则解析，并给出 warning。
6. 可重新解析已上传简历。

当前边界：

1. 扫描件 PDF 不做 OCR。
2. 当前上传接口对不可解析文件会返回 `422`，不会把 `ocr_required` 作为成功简历记录落库。
3. 正式 OCR 未纳入当前已满足范围。

对应能力：

```text
POST /api/resumes/text
POST /api/resumes/upload
GET  /api/resumes
GET  /api/resumes/{id}
POST /api/resumes/{id}/parse
```

### 3.3 候选人画像

已满足：

1. 基于简历生成画像草稿。
2. 支持手动创建画像。
3. 支持画像确认。
4. 支持多画像列表查询。
5. 已包含目标岗位、城市、薪资、年限、当前状态、到岗时间、技能、项目、行业偏好、公司偏好等字段。
6. 支持外包、驻场、大小周、销售性质岗位过滤开关。
7. 支持黑名单公司和关键词。

当前产品规则：

1. 外包、驻场、大小周、销售性质岗位默认不自动过滤。
2. 只有用户明确开启过滤项时才过滤。

对应能力：

```text
POST /api/profiles
GET  /api/profiles
POST /api/profiles/{id}/confirm
```

### 3.4 BOSS 账号与登录状态

已满足：

1. 创建 BOSS 账号记录。
2. 查询 BOSS 账号列表。
3. 准备 BOSS 登录会话。
4. 本机登录确认。
5. 查询登录状态。
6. 记录 browser session，供后台查看。

当前实现方式：

1. SaaS 后端不直接接管公网用户的 BOSS Cookie。
2. 登录动作以本机 Local Worker / 本机浏览器为主。
3. 当前 `login-session` 会把账号标记为 `local_confirmed`，产品语义是“用户将通过本机登录态执行”。

对应能力：

```text
POST /api/boss-accounts
GET  /api/boss-accounts
POST /api/boss-accounts/{id}/login-session
POST /api/boss-accounts/{id}/local-login-confirm
GET  /api/boss-accounts/{id}/login-status
```

### 3.5 投递任务

已满足：

1. 创建投递任务。
2. 任务绑定 BOSS 账号和候选人画像。
3. 支持关键词、城市、目标投递数。
4. 支持任务状态流转：草稿、等待本机 Worker、运行、暂停、恢复、取消、完成、无匹配、失败。
5. 支持启动任务时生成 Worker payload。
6. 支持任务 heartbeat。
7. 支持 Worker 完成后回传结果。
8. 支持任务进度查询。
9. 支持任务事件查询。

当前支持的任务模式：

| 模式值 | 当前含义 |
| --- | --- |
| `recommend_only` | 推荐/建议模式，不直接确认投递 |
| `manual` | 手动模式 |
| `confirm_apply` | 确认投递模式，投递记录为待用户确认 |
| `auto_apply` | 自动投递模式，符合条件时记录为已投递 |

对应能力：

```text
POST /api/delivery-tasks
GET  /api/delivery-tasks
POST /api/delivery-tasks/{id}/start
POST /api/delivery-tasks/{id}/pause
POST /api/delivery-tasks/{id}/resume
POST /api/delivery-tasks/{id}/cancel
GET  /api/delivery-tasks/{id}/progress
POST /api/delivery-tasks/{id}/heartbeat
POST /api/delivery-tasks/{id}/agent-complete
GET  /api/delivery-tasks/{id}/events
```

### 3.6 岗位扫描与岗位快照

已满足：

1. dry-run 岗位扫描。
2. 真实 BOSS 只读扫描入口。
3. 岗位快照落库。
4. 岗位列表查询。
5. 已投递岗位列表查询。

当前边界：

1. Docker 容器内默认不适合真实 BOSS 扫描，因为没有宿主机 Chrome Profile 和扫码登录态。
2. 真实扫描依赖本机环境、BOSS 页面状态和账号风控状态。
3. dry-run 可用于 API 闭环和演示，不代表真实投递成功。

对应能力：

```text
POST /api/delivery-tasks/{id}/scan
GET  /api/delivery-tasks/{id}/jobs
GET  /api/delivery-tasks/{id}/applied-jobs
```

### 3.7 岗位匹配与投递记录

已满足：

1. 复用本地 `jd_matcher.py` 评分规则。
2. 根据画像、薪资、岗位 JD、标题等信息输出匹配分。
3. 低于 60 分或命中硬过滤时决策为 `skip`。
4. `skip` 岗位不允许确认投递。
5. 匹配通过岗位可生成投递记录。
6. 自动生成基于画像和岗位的招呼语。
7. 确认投递模式下，投递记录状态为 `pending_user_confirm`。
8. 自动投递模式下，投递记录可直接标记为 `applied`。

对应能力：

```text
POST /api/jobs/{id}/match
POST /api/jobs/{id}/confirm-apply
GET  /api/delivery-tasks/{id}/delivery-records
```

### 3.8 HR 消息与回复建议

已满足：

1. 创建 HR 会话。
2. 追加 HR / 用户 / 系统消息。
3. 查询会话列表。
4. 复用本地 `reply_engine.py` 生成回复建议。
5. 复用本地 `reply_guard.py` 做回复安全清洗。
6. 识别消息意图。
7. 输出风险等级。
8. 根据任务模式和风险等级决定发送策略。
9. 中高风险生成待确认回复。
10. 中高风险写入风险事件。

风险策略：

| 风险等级 | 当前处理 |
| --- | --- |
| 低风险 | 托管/自动策略下可自动发送，其它模式需确认 |
| 中风险 | 生成待确认，不自动发送 |
| 高风险 | 生成待确认，写入风险事件 |

对应能力：

```text
POST /api/messages/threads
POST /api/messages/threads/{id}/messages
GET  /api/messages/threads
POST /api/messages/threads/{id}/reply-suggestions
GET  /api/reply-suggestions
```

### 3.9 后台监控

已满足：

1. 用户列表。
2. 任务列表。
3. 浏览器会话列表。
4. 风险事件列表。
5. 操作日志列表。

对应能力：

```text
GET /api/admin/users
GET /api/admin/tasks
GET /api/admin/browser-sessions
GET /api/admin/risk-events
GET /api/admin/operation-logs
```

### 3.10 部署与运行

已满足：

1. 本地 FastAPI 启动。
2. Dockerfile。
3. docker-compose。
4. SQLite 数据卷。
5. `/api/health` 健康检查。
6. 可选 Basic Auth 环境变量保护公网预览站。
7. Windows / macOS 本机 Worker 启动脚本。
8. macOS Worker App 构建脚本。

## 4. 当前用户主流程

### 4.1 首次使用流程

1. 用户打开 SaaS 工作台。
2. 注册或登录账号。
3. 粘贴简历文本，或上传文本型 PDF / DOCX / TXT 简历。
4. 系统生成候选人画像。
5. 用户确认城市、期望薪资、目标投递数。
6. 系统创建 BOSS 账号记录和投递任务。
7. 用户启动本机 Local Worker。
8. 用户在本机受控浏览器完成 BOSS 登录。
9. 用户点击启动任务。
10. Local Worker 执行真实 BOSS 搜索和沟通。
11. 工作台展示任务状态和成功投递结果。

### 4.2 任务执行流程

```text
任务创建
-> start 生成 worker_payload
-> 前端调用 127.0.0.1:8790/run-task
-> Local Worker 运行本地 cmd_run
-> 扫描岗位并按画像过滤
-> 点击沟通并写本地 apply log
-> 回传 applied_jobs 和 progress
-> SaaS 更新任务状态
```

## 5. 数据对象

当前 SQLite 已覆盖以下核心对象：

| 数据对象 | 用途 |
| --- | --- |
| `users` | 用户账号 |
| `auth_sessions` | 登录 token |
| `resumes` | 简历文件、文本和解析结果 |
| `profiles` | 候选人画像 |
| `boss_accounts` | BOSS 账号记录和登录态标记 |
| `delivery_tasks` | 投递任务和进度 |
| `browser_sessions` | 登录/浏览器会话 |
| `job_snapshots` | 岗位快照 |
| `job_match_results` | 岗位匹配结果 |
| `delivery_records` | 投递记录 |
| `conversation_threads` | HR 会话 |
| `conversation_messages` | 会话消息 |
| `reply_suggestions` | 回复建议 |
| `risk_events` | 风险事件 |
| `operation_logs` | 操作日志 |

同时保留本地工具原有的 `applications`、`conversations`、`ai_calls`、`interviews` 等表，用于兼容本地自动化运行数据。

## 6. 安全与产品边界

当前已满足的安全边界：

1. 不绕过 BOSS 验证码。
2. 不绕过 BOSS 登录风控。
3. 不在服务端强行读取用户本机 BOSS Cookie。
4. 中高风险 HR 消息不自动发送。
5. 低匹配岗位不允许投递确认。
6. 跨用户数据隔离。
7. 运行日志和风险事件可追踪。
8. AI 回复发送前经过安全清洗。

当前需要继续强化的安全边界：

1. 管理员接口当前没有独立管理员鉴权。
2. SQLite 未做字段级加密。
3. BOSS 登录状态当前更多是本机确认语义，不等同于服务端持久可验证登录态。
4. 真实投递执行依赖 BOSS 页面结构和账号状态，需要持续适配。

## 7. 当前验收证据

本次复核命令：

```bash
cd boss-auto-apply
python3 -m py_compile storage.py saas_api.py local_worker.py saas_worker.py
node --check saas_web/app.js
```

通过项：

1. Python 语法编译通过。
2. 前端 `saas_web/app.js` 语法检查通过。

自动化用例当前状态：

1. `_test_saas_mvp_cases.py`（历史用例脚本，未随仓库分发）已开始执行并通过前置注册、登录、文本简历、TXT 上传、PDF/DOCX 基础解析链路。
2. 用例在 `BSM-P1-009` 扫描件 PDF 场景失败。
3. 失败原因是当前上传接口对 `ocr_required` 解析状态返回 `422`，而旧测试用例仍预期接口返回 200 且状态为 `ocr_required`。

产品结论：

1. “扫描件 PDF OCR 识别状态落库”不能算当前已满足需求。
2. “扫描件 PDF 不支持 OCR，并以错误提示拒绝继续生成画像”是当前真实产品行为。
3. 其它已列出的能力基于当前代码结构、接口实现和已有测试覆盖整理。

## 8. 尚未满足 / 不应误认为已完成

以下能力不属于当前已满足范围：

1. 完整商业化套餐、计费、订阅。
2. 多平台投递：猎聘、拉勾、智联等。
3. 服务端统一托管真实 BOSS Cookie。
4. 完整 Redis / Celery 分布式任务队列。
5. 多用户多任务并发调度。
6. 生产级管理员权限体系。
7. 扫描件 PDF OCR。
8. 真实 BOSS 全链路自动化稳定验收。
9. Playwright UI 点击回归。
10. 完整运营看板和导出报表。
11. 高级 A/B 话术实验。
12. 简历自动优化。

## 9. 下一阶段建议

建议按以下顺序推进：

1. 修正扫描件 PDF 产品行为与测试用例的一致性：要么保留 `422` 并更新测试，要么允许落库 `ocr_required`。
2. 给管理员接口补鉴权。
3. 补一套 Playwright UI 点击回归，覆盖登录、简历、画像、任务、启动 Worker、结果展示。
4. 固化 Local Worker 与 SaaS 的正式交互协议，包括心跳、失败、取消和结果回传。
5. 做真实 BOSS 验收清单：扫码登录、搜索、筛选、点击沟通、达到上限、页面结构变化、账号风控。
6. 引入 Redis / Celery 前，先把 SQLite 任务状态和幂等去重规则稳定下来。
