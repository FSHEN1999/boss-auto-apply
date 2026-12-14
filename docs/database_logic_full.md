# BOSS SaaS / 自动回复 数据库逻辑说明

本文档梳理当前 `boss-auto-apply` 项目的数据库主链、辅助链、文件态残留、表之间的关联关系，以及自动投递与自动回复的数据流。

文档目标：

- 说明每张表的职责
- 说明表与表如何关联
- 说明当前哪些流程已经走数据库主链
- 说明哪些数据仍然来自文件态
- 为后续继续收口文件态数据提供统一参考

---

## 1. 总览

当前项目存在两种数据承载方式：

1. 数据库主链
   - 面向 SaaS 用户、画像、任务、岗位、投递、会话、建议回复、风险事件
   - 设计目标是成为最终单一事实源

2. 文件态运行数据
   - 面向本机自动化运行时状态
   - 例如 `chat_states.json`、`jobs_log.csv`、`jd_cache.json`、`ai_calls.jsonl`
   - 其中一部分已经开始向数据库同步

从设计上，数据库主链应覆盖：

- 用户与认证
- 简历与画像
- BOSS 账号与登录态
- 投递任务
- 岗位扫描与匹配
- 投递结果
- HR 会话与回复建议
- 风险事件
- 操作审计

---

## 2. 核心实体关系图

```mermaid
erDiagram
    users ||--o{ auth_sessions : has
    users ||--o{ resumes : owns
    users ||--o{ profiles : owns
    users ||--o{ boss_accounts : owns
    users ||--o{ delivery_tasks : owns
    users ||--o{ browser_sessions : owns
    users ||--o{ conversation_threads : owns
    users ||--o{ conversation_messages : owns
    users ||--o{ reply_suggestions : owns
    users ||--o{ risk_events : owns

    resumes ||--o{ profiles : referenced_by
    profiles ||--o{ delivery_tasks : drives
    profiles ||--o{ job_match_results : used_by
    profiles ||--o{ delivery_records : used_by

    boss_accounts ||--o{ delivery_tasks : used_by
    boss_accounts ||--o{ browser_sessions : used_by
    boss_accounts ||--o{ job_snapshots : used_by
    boss_accounts ||--o{ delivery_records : used_by
    boss_accounts ||--o{ conversation_threads : used_by
    boss_accounts ||--o{ risk_events : used_by

    delivery_tasks ||--o{ job_snapshots : produces
    delivery_tasks ||--o{ job_match_results : produces
    delivery_tasks ||--o{ delivery_records : produces
    delivery_tasks ||--o{ reply_suggestions : optional_link
    delivery_tasks ||--o{ risk_events : optional_link
    delivery_tasks ||--o{ operation_logs : traced_by

    job_snapshots ||--o{ job_match_results : matched_by
    job_snapshots ||--o{ delivery_records : applied_as
    job_snapshots ||--o| conversation_threads : may_seed

    conversation_threads ||--o{ conversation_messages : contains
    conversation_threads ||--o{ reply_suggestions : generates

    conversation_messages ||--o{ reply_suggestions : source_message
```

---

## 3. 主业务链路图

```mermaid
flowchart TD
    A["SaaS 用户注册/登录"] --> B["users"]
    B --> C["上传/录入简历"]
    C --> D["resumes"]
    D --> E["生成画像"]
    E --> F["profiles"]
    F --> G["创建 BOSS 账号"]
    G --> H["boss_accounts"]
    H --> I["准备登录会话"]
    I --> J["browser_sessions"]
    F --> K["创建投递任务"]
    H --> K
    K --> L["delivery_tasks"]
    L --> M["扫描岗位"]
    M --> N["job_snapshots"]
    N --> O["岗位匹配/评分"]
    O --> P["job_match_results"]
    P --> Q["确认投递/自动投递"]
    Q --> R["delivery_records"]
    R --> S["进入 HR 会话"]
    S --> T["conversation_threads"]
    T --> U["conversation_messages"]
    U --> V["reply_suggestions"]
    U --> W["risk_events"]
    A --> X["operation_logs"]
    K --> X
    Q --> X
    V --> X
```

---

## 4. 表说明

### 4.1 用户与认证

#### `users`

作用：

- SaaS 用户主表
- 是几乎所有业务表的根节点

关键字段：

- `id`
- `email`
- `phone`
- `password_hash`
- `status`
- `created_at`
- `updated_at`

关联：

- `auth_sessions.user_id -> users.id`
- `resumes.user_id -> users.id`
- `profiles.user_id -> users.id`
- `boss_accounts.user_id -> users.id`
- `delivery_tasks.user_id -> users.id`
- `browser_sessions.user_id -> users.id`
- `conversation_threads.user_id -> users.id`
- `conversation_messages.user_id -> users.id`
- `reply_suggestions.user_id -> users.id`
- `risk_events.user_id -> users.id`

#### `auth_sessions`

作用：

- 存用户登录 token 会话
- 支撑 `/api/auth/me` 与当前用户识别

关键字段：

- `token`
- `user_id`
- `created_at`
- `expires_at`
- `revoked_at`

---

### 4.2 简历与画像

#### `resumes`

作用：

- 存简历文件、文本、解析状态和解析结果

关键字段：

- `id`
- `user_id`
- `file_url`
- `file_type`
- `raw_text`
- `parse_status`
- `parsed_json`

#### `profiles`

作用：

- 存用户画像
- 是投递策略、薪资策略、城市策略、关键词扩展、过滤条件的主来源

关键字段：

- `id`
- `user_id`
- `resume_id`
- `name`
- `target_titles`
- `target_cities`
- `expected_salary_min_k`
- `expected_salary_max_k`
- `years_experience`
- `skills`
- `industry_preferences`
- `company_preferences`
- `filter_outsource`
- `filter_onsite`
- `filter_big_small_week`
- `filter_sales`
- `blacklist_companies`
- `blacklist_keywords`
- `confirmed_at`

说明：

- `target_titles`、`target_cities`、`skills`、偏好与黑名单字段本质是 JSON 字符串
- 当前“投递页选的城市和期望薪资”都以 `profiles` 为画像源

---

### 4.3 BOSS 账号与登录会话

#### `boss_accounts`

作用：

- 表示一个 SaaS 用户绑定的 BOSS 登录主体
- 一般和本机 Chrome / 扫码登录态绑定

关键字段：

- `id`
- `user_id`
- `display_name`
- `login_status`
- `encrypted_storage_state`
- `last_login_at`
- `last_check_at`
- `status`

#### `browser_sessions`

作用：

- 记录本机/扫码登录窗口会话
- 用于追踪“打开浏览器、等待扫码、已登录、错误”等过程状态

关键字段：

- `id`
- `user_id`
- `boss_account_id`
- `worker_id`
- `session_status`
- `last_url`
- `last_screenshot_url`

---

### 4.4 投递任务主链

#### `delivery_tasks`

作用：

- 投递任务总表
- 当前任务的城市、关键词、目标数量、运行状态、进度 JSON 都在这里

关键字段：

- `id`
- `user_id`
- `boss_account_id`
- `profile_id`
- `mode`
- `status`
- `keywords`
- `city`
- `target_apply_count`
- `run_until_no_match`
- `progress_json`
- `last_progress_at`
- `last_error`
- `started_at`
- `ended_at`

说明：

- 当前很多“运行期汇总信息”仍然被写进 `progress_json`
- 例如 `applied_jobs`、`considered`、`matched`、`skipped`、`worker_id`

#### `job_snapshots`

作用：

- 存扫描到的岗位快照
- 是岗位匹配、确认投递、聊天线程挂接的基础实体

关键字段：

- `id`
- `task_id`
- `user_id`
- `boss_account_id`
- `source_url`
- `title`
- `company`
- `city`
- `salary_text`
- `salary_min_k`
- `salary_max_k`
- `tags`
- `jd_text`
- `raw_snapshot`

说明：

- 现在已经支持从本机 worker 完成结果回补进这张表
- 新逻辑也会尽量用 `jd_cache` 补齐 `source_url / jd_text / tags`

#### `job_match_results`

作用：

- 存岗位与画像的匹配结果
- 是“为什么投/为什么跳过”的结构化解释表

关键字段：

- `job_snapshot_id`
- `task_id`
- `profile_id`
- `score`
- `decision`
- `reason`
- `hard_skip`
- `ai_review_json`

#### `delivery_records`

作用：

- 存真实投递结果
- 可以理解为“这个岗位在这个任务下真的被投过/打过招呼”

关键字段：

- `task_id`
- `job_snapshot_id`
- `user_id`
- `boss_account_id`
- `profile_id`
- `mode`
- `status`
- `greeting_text`
- `error_message`
- `applied_at`

说明：

- 现在已经支持从本机 worker 的 `applied_jobs` 回补进来

---

### 4.5 HR 会话与自动回复链

#### `conversation_threads`

作用：

- 一条 HR 会话线程
- 挂在用户和 BOSS 账号下面，可选关联一个岗位快照

关键字段：

- `user_id`
- `boss_account_id`
- `job_snapshot_id`
- `company`
- `hr_name`
- `job_title`
- `stage`
- `last_intent`
- `last_message_at`

#### `conversation_messages`

作用：

- 会话内消息明细

关键字段：

- `thread_id`
- `user_id`
- `sender_type`
- `message_text`
- `message_time`
- `raw_message`

#### `reply_suggestions`

作用：

- 自动回复建议表
- 存意图、风险等级、建议话术、发送策略、发送状态

关键字段：

- `thread_id`
- `message_id`
- `task_id`
- `user_id`
- `intent`
- `risk_level`
- `suggested_text`
- `send_policy`
- `status`
- `safety_notes`
- `confirmed_by_user_at`
- `sent_at`

#### `risk_events`

作用：

- 记录高风险/中风险提醒
- 是“自动回复为什么没发”或“为什么要人工接管”的留痕表

关键字段：

- `user_id`
- `task_id`
- `boss_account_id`
- `event_type`
- `risk_level`
- `message`
- `action_taken`
- `screenshot_url`
- `raw_context`

---

### 4.6 审计与兼容层

#### `operation_logs`

作用：

- 统一操作审计表
- 记录用户、worker、自动流程做过什么动作

关键字段：

- `user_id`
- `task_id`
- `actor_type`
- `action`
- `target_type`
- `target_id`
- `message`
- `metadata`

#### `applications`

作用：

- 旧投递日志 `jobs_log.csv` 的兼容表
- 更像历史导入和辅助分析表

#### `conversations`

作用：

- `chat_states.json` 的兼容同步表
- 不是最终 SaaS 会话主链

#### `ai_calls`

作用：

- AI 调用日志表
- 记录调用时间、provider、model、purpose、status、预览和返回文本

#### `interviews`

作用：

- 面试记录表

#### `chat_replied_state`

作用：

- 承接宿主机 `chat_state.json` 的去重状态
- 属于运行态辅助表，不是业务主链实体

字段：

- `chat_id`
- `last_msg`
- `handled_at`
- `raw_key`

---

## 5. 文件态与数据库的边界

### 5.1 已经有明确数据库承接的文件

#### `data/ai_calls.jsonl`

承接到：

- `ai_calls`

说明：

- 现在既保留文件日志，也会进数据库

#### `data/chat_states.json`

承接到：

- `conversations`

说明：

- 这是兼容同步，不是最终聊天主链

#### `data/jobs_log.csv`

承接到：

- `applications`

说明：

- 这是一种旧链路兼容，不是正式投递主链

---

### 5.2 已部分收口，但还不是完全主链化的文件

#### `data/jd_cache.json`

现状：

- 存岗位标题、公司、薪资、JD、标签、URL
- 内容与 `job_snapshots` 高度重合
- 已通过 `jd_cache_entries` 辅助表承接历史缓存

收口策略：

- 不直接把全部历史缓存硬灌进 `job_snapshots`
- 原因是 `job_snapshots` 必须合法挂在 `delivery_tasks` 下
- 现已改成：今后本机 worker 回补 `job_snapshots` 时，优先从 `jd_cache` 吸收 `source_url / jd / tags`
- `storage.py` 同步时只写 `jd_cache_entries`，不再创建 `task_id / user_id / boss_account_id = 0` 的脏岗位快照

#### `data/applied.json`

现状：

- 只是已投递 URL 集合
- 缺少 `task_id / profile_id / boss_account_id`
- 已通过 `applied_url_state` 辅助表承接 URL 去重态，并尽量关联已有主链岗位/投递记录

收口策略：

- 不直接生造 `delivery_records`
- 避免污染主链

#### `data/chat_state.json`

现状：

- 存聊天去重状态

收口策略：

- 已新增 `chat_replied_state` 表来承接

---

### 5.3 仍然是纯运行态文件

#### `data/apply_status.json`

作用：

- 本机自动化进度快照

现状：

- dashboard 会直接读取
- 部分信息和 `delivery_tasks.progress_json` 职责重叠

#### `data/cookies.chrome_profile_fengshen.json`

作用：

- 本机受控浏览器 cookie 快照

说明：

- 这类文件不适合进入业务数据库

---

## 6. 当前自动回复与数据库的关系

当前自动回复链路是混合态：

1. SaaS 页面和任务配置
   - 已经在数据库主链
2. 本机 worker 的真实执行
   - 历史上大量依赖文件态
3. 本机任务完成结果
   - 现在已经能回补 `job_snapshots / job_match_results / delivery_records`
4. 自动回复工作台
   - 正在从文件态汇总逐步过渡到数据库主链

这意味着当前系统已经不是“纯文件版”，但也还没有完全做到“所有自动回复数据都只认数据库”。

---

## 7. 当前数据库现状

根据本地实际库与代码状态，当前可确认：

- `users / profiles / boss_accounts / delivery_tasks` 是稳定主链
- `job_snapshots / job_match_results / delivery_records` 已经开始被真实任务回补
- `ai_calls` 已经有实际数据
- `conversation_threads / conversation_messages / reply_suggestions / risk_events` 设计已就位，但自动回复工作台仍有较多文件态遗留

---

## 8. 建议的后续收口顺序

推荐顺序：

1. 让自动回复工作台优先读数据库主链
   - 优先使用 `delivery_tasks / job_snapshots / delivery_records / ai_calls`
2. 继续把文件态聊天链路迁移到
   - `conversation_threads`
   - `conversation_messages`
   - `reply_suggestions`
   - `risk_events`
3. 为历史缓存单独建立辅助表，而不是硬塞主链
   - `jd_cache_entries` 已用于承接 `jd_cache.json`
   - `applied_url_state` 已用于承接 `applied.json`

这样做的好处是：

- 主链保持干净
- 历史兼容数据也不丢
- 后续分析和报表可以统一走数据库

---

## 9. 一句话总结

当前数据库设计已经足够支撑完整 SaaS 主链：

`users -> profiles / boss_accounts -> delivery_tasks -> job_snapshots -> job_match_results / delivery_records -> conversation_threads / reply_suggestions / risk_events`

真正的工作重点已经从“缺表”变成了“把宿主机文件态运行数据稳定收口进这条主链，并减少对 json/csv 的依赖”。
