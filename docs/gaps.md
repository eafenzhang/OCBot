# 对接差距（DS Bot 0.4.12，2026-12-15 核查并补齐）

> 契约端点来自 `third_party/DS-Bot/ds-bot/src/host/channel.js`，引擎处理器来自
> `apps/engine/src/routes/bot.mjs`，opencode 路由来自 CLI 的 `/openapi.json`。
> 运行 `node scripts/compare-contract.mjs --write` 可刷新文末计数。

## 契约总览

| 项 | 数量 |
| --- | --- |
| DS Bot 契约端点 | 201 |
| 引擎已对接（契约端点） | 61 |
| 已删除（返回 `bot/unsupported`） | 63 |
| 未对接（返回 `bot/not-implemented`） | 77 |
| 引擎自定义扩展端点 | 35+ |

## 2026-12-16 第四批：定时任务提示词任务与真实模型验收

- **定时任务 prompt 任务**：构建期增强 `schedules.js`，非脚本任务也显示「立即运行」按钮与最近运行摘要（带上次运行时间）；引擎 `schedule-run` 返回 `{ result, view }` 与脚本任务一致的形状，触发后界面刷新任务状态。
- **真实模型端到端验收（已执行）**：临时数据目录启动源引擎，通过 `opencode-go/deepseek-v4.1-flash` 发送带写文件指令的消息，模型创建 `ocbot-e2e.txt` 并回复 done；`run-stats` 返回 6 个上下文桶，`session-controls` 返回上下文压力与 System/Tools/Messages 分解；会话 SSE 快照包含 `workspace/changes` 事件；`permission-list` 正常返回。说明真实会话路径的 Changes 事件、上下文计量与写文件流程已打通。
- 仍待人工视觉验收：新增弹窗/角色卡片的截图检查（文件编辑框、MCP/权限卡片、技能菜单、群待办输入框、ContextMeter 弹层）。

## 2026-12-16 再追加：文件编辑、技能、群待办、权限规则、托盘加固

- **Files 文件编辑**：构建期增强 `file-preview.js`，文本/代码/Markdown 等可复制且未截断的文件在预览栏新增「编辑」按钮，弹出模态文本编辑框；Ctrl+S 保存、Esc/取消关闭，保存调用 `workspace-write` 后触发原有 `onReload` 重新读取；错误在弹窗内显示。
- **技能激活**：正常聊天动作补上 `sessionSkills`（`session-skills`），`/` 菜单会列出 opencode 技能；发送以 `/<技能名>` 开头的消息时引擎先查 `/skill` 并调用 `session-skill` 激活，再正常发送消息。
- **群待办新增入口**：增强群设置 `GroupTodos` 卡片，增加输入框和添加按钮，调用新增的 `roomTodoAdd` 动作写入 `room-todo`；勾选/删除/清理完成复用原接口。
- **权限规则**：新增 `permission-list` / `permission-delete` 端点映射 opencode `/permission/saved`；关于页新增「权限规则」卡片，显示 action/resource 并支持二次点击撤销。
- **托盘加固**：监听 `TaskbarCreated` 消息，资源管理器重启后自动重新添加托盘图标；托盘图标改用 `PrivateExtractIconsW` 按系统小图标尺寸提取，改善高 DPI 清晰度；保留独立 Edge profile 与自带日志。

## 2026-12-16 追加：Changes 卡片、上下文、MCP、托盘/单实例

- **原生 Changes 卡片**：`history.view` 在最新已完成的助手回复后注入 `workspace/changes` 事件（仅当 opencode `session/diff` 有文件时；seq 稳定、按 diff 指纹递增），原生 `SessionChangesRow` / `ChangesCard` 可打开右侧 `ChangesReview`，通过 `workspace-changes` 按 seq 读取汇总与逐文件 hunk。**限制**：opencode 只提供整个 session 的工作区 diff，没有严格逐轮 diff，卡片显示的是当前会话累计改动。
- **上下文用量**：`session-controls` 返回 `contextPressure` / `contextBreakdown`（System/Tools/Messages），输入框右侧原生 ContextMeter 在压力 ≥70% 时显示并在弹层中分解；`run-stats` 额外返回 `contextBuckets` 与 `instructions`，详情抽屉状态行显示上下文桶摘要和指令条目数（构建期增强 `text.js`）。
- **MCP 管理**：修复 `mcp-list` 状态解析（兼容对象状态与错误）；新增 `mcp-save/delete/connect/disconnect` 映射 opencode `/experimental/mcp/{server}` PUT/DELETE/connect/disconnect；关于页新增「MCP 服务器」卡片，可查看状态、添加/更新本地命令或 HTTP 服务器、连接/断开、二次确认删除。已用真实 opencode 实测添加和删除。
- **opencode 新接口**：新增引擎端点 `session-instructions`、`session-instruction-set/delete`、`session-inbox`、`session-inbox-update/delete`、`session-skill`、`workspace-write`、`workspace-find`（工作区相对路径限制、4MB 文本上限、拒绝路径逃逸）；这些暂无专门 UI 入口，其中 Files 面板仍为只读。
- **托盘与单实例**：启动器新增 Win32 托盘图标隐藏窗口（打开/退出菜单）；第二次启动通过托盘窗口把命令交给已有实例，优先聚焦/恢复已有 OC Bot Edge 窗口，而不是再开一个；窗口关闭后托盘仍在，点击打开可重新打开窗口，引擎空闲退出则自动重启新实例。退出菜单关闭 OC Bot 窗口并移除托盘。托盘窗口/图标使用原生 Win32 FFI（不新增 crate）；Edge app 窗口使用 `%APPDATA%\OCBot\edge` 独立 user-data-dir，避免与用户现有 Edge 窗口冲突。已实测托盘窗口、二次启动聚焦、关窗后托盘重开。

## 2026-12-16 本轮接入（执行上一轮计划）

契约最新计数：已对接 **86**、已删除 60、未对接 **55**（详见文末自动计数）。

### 已接入的原生功能

- **记忆系统（memory-* 11 个 + learning 面板入口）**：新增本地存储 `memory.json`，完整实现 `memory-view/add/edit/forget/pin/move/layer/history/restore/tidy-undo/ask`；`state.memory=true` 打开 DS Bot 原生 Memory 面板、Bot/群聊详情抽屉 Memory 行，支持摘要、条目编辑/删除/固定/移动、历史分页与撤销。备注：memory 工具不会自动写入，记忆通过面板的 Ask/Save 或后续接入工具注入扩展。
- **旁支对话 / By-the-way**：`side-new/ask/cancel/close` + `btw-delete`；每条提问用临时 opencode session 读取主会话快照回答（不带工具、不写主会话），完成后删除临时会话；`/side` 与 Bot 侧栏旁支面板可用；聊天持久化到 `side.json` 并通过 `state.sideChats` 实时刷新；引擎重启时未完成条目会自动标失败。
- **原生 Usage 页**：`usage` 端点按浏览器时区返回 `owners/models/kinds/rows/now/scanning`；恢复 DS Bot `UsagePage`（从 features 裁剪列表移除，并去掉 bridge 的用量菜单隐藏和 settings-overview 用量 Tile 裁剪）；台账采样间隔缩短到 60 秒，打开用量页时立即采样一次。
- **Sidebar 分区**：`section-save/order/delete` 持久化到 `team.json`；Bot/群聊状态带 `sectionId`；支持新建、重命名、折叠、移动、排序、解组；`set-flags` 支持群聊与 `sectionId`，并补了 `pin-order` 拖拽排序处理。
- **头像库**：`avatar-library/import/delete` + `avatar`；本地 `avatars/` 按内容哈希存储、校验图片魔数、限制 500 张/2 MB；创建 Bot 的「Upload photo / Library」按钮恢复，Bot/群聊设置的头像选择与清除可用，`state.bots/rooms.avatar` 内联返回；请求体上限调到 8 MB 以容纳批量导入。
- **改动审查后端**：`changes-check` 与 `workspace-changes` 已实现，基于 opencode `session/diff` 返回汇总和解析后的 hunk 行，按文件 index 返回 unified diff 文本。**限制**：opencode 不提供逐轮 `workspace/changes` 事件，原生会话内 Changes 卡片事件尚未合成，目前没有 UI 入口会主动打开该审查标签。
- 其他：`btw-delete`、`avatar` 计入契约；create/update bot/room 支持保存头像与分区字段。

### 仍未对接的 55 个（分组）

- **云端 / 宿主专属 / 不计划接**：`chatgpt-*`（5）、`deepseek-services*`（3）、`local-agents`、`browser-*`（6）、`private-release`、`speech-*`（5）、`hello`、`image`、`learning-answer`、`view-reply`
- **团队协作 / DS Bot 调度协议（opencode 无直接对应）**：`task-note`、`task-cancel`、`bot-task-read`、`bot-task-send`、`bot-steer-queue`、`bot-move-to-background`、`bot-stop-task`、`goal-draft`、`goal-control`、`abandon-work`、`resume-work`、`cancel-work`、`resume`、`resume-room-pause`、`recover-session`、`exchange`、`exchange-text`、`group-relay-replies`
- **经典 Agent 模式（入口已隐藏）**：`add-agent`、`agent-adopt/archive/chat/rename/session`、`remove-agent`、`stop-agent`、`stop-subagent`、`session-subagents`、`session-trace`、`session-mentions`
- **opencode 有接口但还没有 UI 入口**：会话收件箱、上下文用量/指令条目、文件写入/查找、技能激活、MCP 写操作、默认模型/Provider 认证、产物与媒体、后台任务记录、图片/视频/语音生成、VCS 扩展（diff/base/init）、远程机器、插件管理

## 本轮已补齐（2026-12-15）

### 原生界面与能力

- 原生右侧工作区 Files：`workspace-list` 分页/root、`workspace-read` offset/byteLimit、`workspace-search`、watch/unwatch
- 原生右侧工作区 Terminal：`terminal-open/list/input/resize/rename/clear/close/shells` + feed `terminal`/`terminal-exit`，xterm 直接显示
- 原生 Scheduled tasks：`schedules`/`schedule-create/delete/pause/enable/run` 映射 opencode automations（daily/weekly 转 cron）
- 设置→团队→定时任务页、Bot 设置定时任务卡片、输入框 `+` 定时任务入口全部恢复


### 修复保留界面里的死入口

- `set-prefs`：外观/通用偏好保存（写入 `team.json` 的 `prefs`，主题切换不再报错）
- `dsBotApp.dataLocation`：修复设置→通用整页崩溃；`folders`/`team-workspace`/`folder-pick`/`folder-mkdir` 可浏览/新建/切换工作区
- `background-add`/`background-picture`/`set-chat-background`：窗口背景图与 Bot/群聊聊天背景
- `run-stats`：详情抽屉的状态行（turns/速度/缓存/上下文）
- `markdown-image`：Markdown 与工作区图片显示
- `file-download`：文件卡片下载（工作区/消息附件）
- `thinking`：思考时长
- `duplicate-bot`/`set-main`/`set-flags`/`dismiss-view`：Bot 复制、主 Bot、置顶隐藏、关闭卡片
- `presets`：映射到 opencode `/agent` 列表，选择预设会切换会话 Agent
- `provider-test`/`provider-add`/`provider-models`：Provider 连接测试；自定义 OpenAI 兼容服务商写入 opencode `opencode.json` 并 reload
- `session-fork`：分支会话并创建对应 Bot
- `engine-account-state`/`schedules`/`session-controls` 等 DSH 主机调用返回稳定空结果；经典 Agent 模式、账户登录、用量/插件、语音输入等残留入口已隐藏

### opencode 已有接口的新入口

- 会话分支：`session-fork`（引擎 + 顶栏工具栏按钮）
- 会话导出/导入：`session-export`/`session-import`（自动重映射会话与消息 ID，可重复导入；关于页「会话备份」）
- VCS / worktree：`vcs-info`、`worktree-list`、`worktree-create`、`worktree-remove`、`worktree-switch`（改动抽屉头部显示分支与 worktree 选择/创建）
- 定时任务：`automation-list`/`automation-create`/`automation-update`/`automation-delete`/`automation-action`（对应 opencode `/experimental/automation`，顶栏工具栏「定时任务」抽屉）
- 终端/文件接入 DS Bot 原生右侧工作区；定时任务恢复 DS Bot 原生页面与入口；自建头部/右下角入口全部移除

## 2026-12-15 时仍未对接（81，历史）

- **DS Bot 云端/宿主专属（不计划接入）**：`chatgpt-*`、`deepseek-services*`、`local-agents`、`browser-*`、`speech-*`（听写/语音按钮已隐藏）、`memory-*`、`learning-answer`、`private-release`、`avatar`、`image`、`hello`
- **团队调度/旧 UI 协议**：`abandon-work`/`cancel-work`/`resume-work`/`resume`/`recover-session`、`bot-task-*`、`bot-steer-queue`、`bot-move-to-background`、`task-*`、`goal-*`、`exchange*`、`group-relay-replies`、`resume-room-pause`、`side-*`、`btw-delete`、`view-reply`、`changes-check`、`usage`
- **经典 Agent 模式依赖**：`add-agent` 及 `agent-*`、`remove-agent`/`stop-agent`、`session-trace`/`session-subagents`/`session-mentions`、`stop-subagent`；该模式入口已隐藏
- ~~上游旧定时任务页协议 `schedule-*`~~：已映射 opencode automations，原生 设置→团队→定时任务 / Bot 设置卡片 / `+` 菜单可用
- **其他**：`section-*`（侧栏分组，当前无 UI）等

## 2026-12-16 再核查：还能接入的功能（本轮已完成项见顶部）

原生 Files/Terminal/Scheduled tasks 已接入后，契约剩 77 个未对接端点，opencode 侧和交付侧还有以下可做项。

### A. 有原生界面或明确产品入口的（优先）

| 能力 | 现状 / 数据源 | 可接入内容 | 估时 |
| --- | --- | --- | --- |
| 记忆系统 | `memory-*`（11 个）未对接；DS Bot 有原生 Memory 面板/卡片 | 引擎本地存储（`memory.json` 或 `AGENTS.md` 索引）+ 11 个端点，打开 `state.memory` 即恢复记忆卡片 | 2–3 天 |
| 旁支对话 / By-the-way | `side-ask` `side-cancel` `side-close` `side-new` `btw-delete` | 每条旁支用独立 opencode session，主会话不中断 | 1.5–2 天 |
| 改动审查（原生 Changes 标签） | 已实现 `session-diff`/`vcs-info`；DS Bot 原生 `changes-review.js` 需要 `workspace-changes` 协议 | 补齐 `workspace-changes` 汇总/逐文件 diff，并让会话出现 Changes 卡片/标签 | 1 天 |
| 原生用量页 | 关于页已有汇总；`usage` 端点未接，DS Bot UsagePage 仍移除 | 映射 opencode stats + 本地小时台账，恢复 Usage 设置页 | 1–2 天 |
| 子会话 / 跟踪 | `session-subagents` `session-trace` `session-mentions` `stop-subagent`；opencode `Session.Info.parentID` 可用 | 列出子会话、读取轨迹、停止子代理 | 1–2 天 |
| 权限规则 | opencode `/permission/saved`、`/permission/request`；DS Bot 有权限预设 UI | 展示/撤销已保存的总是允许规则，填充原生 permission picker | 1 天 |
| Sidebar 分区 | `section-save` `section-order` `section-delete` + 本地状态 | 侧栏分组/排序持久化 | 0.5 天 |
| 头像库 | `avatar`、`avatar-import`、`avatar-delete`（当前按前缀返回 unsupported） | 本地头像存储，恢复创建 Bot 的头像选择 | 0.5 天 |
| 语音输入 / 语音对话 | 原生麦克风/语音按钮已隐藏；`speech-*` 5 个端点 | 若 opencode speech/transcription provider 可用，映射 `/experimental/generate/speech`/`transcription` 后取消隐藏 | 1–2 天 |
| Web 搜索设置 | 原生 web-search 页仍移除；opencode `/websearch/provider`、`/websearch` | 恢复联网搜索开关/Provider 选择 | 1 天 |
| 知识学习回复 | `learning-answer` | 属于记忆/自动学习流程的一部分 | 随记忆系统 |

### B. opencode 有接口、还没有入口或只做了一半

| 能力 | opencode 接口 | 说明 | 估时 |
| --- | --- | --- | --- |
| 会话收件箱 / 排队消息项 | `GET/PATCH/DELETE /session/{id}/inbox` | 编辑/删除运行中排队或 steer 的消息 | 0.5 天 |
| 上下文用量 / 指令条目 | `/experimental/session/{id}/context/usage`、`/instructions/entries` | 详情抽屉显示上下文分解与指令来源 | 0.5 天 |
| 文件写入 / 查找 | `/experimental/fs/write`、`/fs/find` | 原生 Files 面板目前只读；可加编辑/查找替换 | 1 天 |
| 技能激活 | `POST /experimental/session/{id}/skill` | 当前 slash 菜单已列出 `session-skills`，可改为真正激活技能 | 0.5 天 |
| MCP 管理 | `GET/PUT/DELETE /mcp`、connect/disconnect | 目前只有关于页只读计数；可加连接/断开/增删 | 0.5–1 天 |
| 默认模型 / Provider 认证 | `/model/default`、`/integration`、`/credential`、`/experimental/config` | 设置里选择默认模型，OAuth/外部集成登录 | 1–2 天 |
| 产物与媒体 | `/experimental/artifacts`、`/blob`、`/experimental/media/{hash}` | 生成结果预览/下载 | 1 天 |
| 后台任务 / 自动化运行记录 | `/experimental/job`、automation run/lastOutput | 定时任务最近运行结果、取消后台任务 | 0.5–1 天 |
| 图片/视频/语音生成 | `/experimental/generate/{image,video,speech,transcription}` | 需要定入口与计费；接好后可复用语音 UI | 1–2 天 |
| VCS 扩展 | `/vcs/diff`、`/vcs/base`、`/vcs/init` | 分支差异查看、初始化仓库 | 0.5 天 |
| 远程机器 | `/experimental/machine/*` | 跨机器执行/文件 | 3–5 天（产品级） |
| 插件管理 | `/plugin`、`/plugin/check`、`/plugin/update` | 需要产品决定是否开放插件页 | 1–2 天 |

### C. 团队协作 / DS Bot 专有协议（opencode 无直接对应，按需做）

- `task-note`、`task-cancel`、`bot-task-read`、`bot-task-send`、`bot-task-*`、`bot-steer-queue`、`bot-move-to-background`：DS Bot 的 Bot 间任务/后台工作；可由 opencode job/automation + 我们自己的 room 协调层实现一部分
- `goal-draft`、`goal-control`、`resume`、`resume-work`、`abandon-work`、`cancel-work`、`resume-room-pause`、`recover-session`：目标/暂停工作流；上游 0.4.9 已删掉 work-pause 卡片，优先级低
- `exchange`、`exchange-text`、`group-relay-replies`：Bot 间消息/exchange；群聊已用 `room-chat` 直读替代
- `changes-check`：可用现有 `vcs-info` 派生，0.2 天
- `view-reply`：DS Bot 旧 request-view 回复；opencode 表单已走 `answer-question`，可映射兜底

### D. 不建议接入（云端/已移除/移动端遗留）

- `chatgpt-*`、`deepseek-services*`、`local-agents`、`browser-*`、`private-release`
- 经典模式 Agent `add-agent` 及 `agent-*`、`remove-agent`、`stop-agent`
- 移动端旧接口 `hello`、`image`
- 交付侧未做：托盘图标、单实例聚焦、更新渠道 stable/beta、增量更新、代码签名、完整 i18n/无障碍

## 非契约的交付项

- 已完成：托盘以外的主要交付体验（单实例可由启动器加互斥量，尚未做）、更新清单签名/暂存、开机自启、单文件独立 exe 与运行时在线安装
- 未做：托盘图标、单实例聚焦、更新渠道（stable/beta）、增量更新、代码签名、完整 i18n/无障碍

## 运行时自动识别与在线安装

独立版/精简版不带 opencode CLI 时，引擎按以下顺序识别本机运行时：

1. `OCBOT_OPENCODE_BIN` 环境变量
2. 引擎同目录 / `resources/opencode/`
3. `%APPDATA%\OCBot\runtime\opencode-cli.exe`（本程序自动安装的副本）
4. `%LOCALAPPDATA%\Programs\OpenCode Rune\opencode-cli.exe`
5. `%APPDATA%\rune-opencode\cli\<version>\opencode-cli.exe`
6. 常见 opencode 安装目录与 `PATH`

都找不到时，从默认来源 `https://anoma.ly/release/opencode/desktop-rune/dev/windows-x64`（可用
`OCBOT_RUNTIME_URL` 或 `settings.json` 的 `runtimeUrl` 覆盖，`OCBOT_RUNTIME_SHA256`/`runtimeSha256` 可选校验）下载 zip，
解压 `opencode-cli.exe` 到数据目录的 `runtime/`，执行 `--version` 验证后启动。
下载/解压进度写入 `runtime-status.json`，启动器首次运行时先显示安装进度页，就绪后自动进入界面。

## UI 上的表现

未实现的 endpoint 返回：

```json
{ "ok": false, "error": { "code": "bot/not-implemented", "message": "..." } }
```

引擎日志会记一行 `unimplemented endpoint`。

<!-- contract-counts -->

| 项 | 数量 |
| --- | --- |
| DS Bot 契约端点 | 201 |
| 已对接 | 86 |
| 已删除（返回 `bot/unsupported`） | 60 |
| 未对接（返回 `bot/not-implemented`） | 55 |

### 2026-12-16 修复：会话无法加载（启动崩溃）

- 现象：界面显示「无法加载这段对话」/ 重试无效；浏览器控制台报 `assembleTeamActions: extra action "sessionSkills" collides with a shared action`。
- 原因：构建期给 `team-core/actions.js` 注入的 `sessionSkills` 与 `classic.extraActions` 已有同名动作冲突，`assembleTeamActions` 在启动时抛错，整个会话视图进入错误边界。
- 修复：移除重复的 `sessionSkills` 注入（技能列表复用已有 classic extraActions，仅保留发送时引擎的技能激活），UI 重新构建；启动器补命名互斥量 `Local\OCBotLauncher`，避免同时双击启动两个独立 exe 时重复解压/启动引擎。

## 2026-12-16 第五批：后台任务、指令条目与压缩按钮

- **后台任务管理**：新增引擎 `job-list` / `job-cancel`（映射 opencode `/experimental/job` 列表与取消），关于页新增「后台任务」卡片，列出任务状态/进度并取消运行中任务。
- **指令条目管理**：关于页新增「指令条目」卡片，读取 Main Bot 当前会话的 `instructions/entries`，支持新增/更新（JSON 或纯文本自动解析）与二次确认删除。
- **ContextMeter 压缩按钮**：正常聊天动作新增 `sessionCompact`（`session-compact`），构建期给正常聊天 ContextMeter 传入 `onCompact`，弹层中可直接压缩会话。
- 校验：浏览器启动无控制台错误；新接口 `job-list`、`job-cancel` 参数校验、`session-instructions` 均通过；构建与 smoke 通过。

## 2026-12-16 第六批：仓库扩展入口

- 新增引擎 `vcs-base` / `vcs-diff` / `vcs-init`（映射 opencode `/vcs/base`、`/vcs/diff`、`/vcs/init`）。
- 关于页新增「仓库」卡片：显示当前工作目录、分支、review base、工作区改动文件（状态/增删行数）；未检测到版本控制时提供二次确认「初始化仓库」。
- 校验：源引擎临时目录实测 vcs-info（分支 master）、vcs-base、vcs-diff；浏览器启动无控制台错误。

### 2026-12-16 任务栏图标清晰度

- 图标源新增 SVG 版本（`ocbot-icon.svg`，按任意 DPI 矢量渲染）以及 32/48/64 独立 PNG，页面同时声明 SVG + 多尺寸 PNG + multi-size ICO，并用 `?v=4` 避开 Edge favicon 缓存。
- `packaging/ocbot.ico` 增加到 16/20/24/32/40/48/64/96/128/256 十档，匹配 125%/150%/200% 任务栏缩放。

### 2026-12-16 交付产物收敛

- 用户要求 `dist/` 只构建并保留 3 个版本：`OCBot-Setup-0.1.0.exe`、`OCBot-Standalone-0.1.0.exe`、`OCBot-Standalone-Setup-0.1.0.exe`。新增 `scripts/package-three.ps1` 自动完成并清理中间产物。

## 2026-12-16 第七批：产物与媒体浏览器

- 新增引擎 `artifacts-list`（opencode `/experimental/artifacts`）、`blobs-list`（`/experimental/blob`）与 `blob-read`（读取 blob 内容并返回 data URL，限制 4 MB）。
- 关于页新增「产物与媒体」卡片：列出 artifacts（标题/provider/可见性，可打开链接）和 media blobs（名称、MIME、大小、图片尺寸），图片最多 12 个缩略图预览，任意 blob 可点击下载。
- 实测：临时源引擎返回 20 个媒体 blob，`blob-read` 读取 PNG 成功并返回 data URL；浏览器关于页卡片渲染正常、无控制台错误。

## 2026-12-16 第八批：按 DS Bot 布局收敛设置页

- **关于 OC Bot 页恢复 DS Bot 原生布局**：只保留 OC Bot 更新检查/更新源 + DS Bot 原生 Hero / Links；移除所有自定义工具卡片、用量摘要、自启动、配额/技能/MCP 行与会话备份。
- **新增设置页「工具 → OC Bot Tools」**（复用 DS Bot Settings 的 Tools 分组与原生设置样式类，独立 React 页面 `ui/src/ocbot-tools-page.js`）：
  - MCP 服务器管理（添加/更新/连接/断开/删除）
  - 仓库（分支、review base、工作区改动、初始化）
  - 后台任务（列表/取消）
  - 产物与媒体（artifacts、blob 缩略图与下载）
  - 会话指令条目
  - 会话备份（导出/导入）
  - 已保存权限规则
  - 启动（开机自启）
- 浏览器实测：关于页只显示更新与原生链接；工具页所有区块正常渲染、无控制台错误。

## 2026-12-16 第九批：修复模型服务商配置

- 自定义服务商补全模型编辑：provider-detail 返回 DS Bot 期望的 family: 'pi-ai'、declared、模型编辑结构与协议选项，新增/编辑服务商时会出现模型编辑器，可添加/删除/修改模型后保存。
- 编辑已有自定义服务商：provider-save 基于 opencode.json 原始条目合并修改，保留模型字段；保存/移除 key；删除最后一个自定义服务商时清理空的 providers 字段。
- 添加服务商列表：providers 的 addable 不再为空，提供 DeepSeek、OpenAI、Z.AI、智谱、Qwen、StepFun、Volcengine、MiniMax、Kimi 等 OpenAI 兼容预设与自定义接口；provider-detail 为预设返回预填模板。
- 浏览器实测：添加服务商页出现预设与自定义接口；自定义服务商可添加模型并保存；已有服务商可修改名称/地址并保存；无控制台错误。

## 2026-12-16 第十批：修复 OpenCode Go 服务商详情

- 托管服务商 provider-detail 补全 models.served 与只读模型列表，OpenCode Go 不再显示 0 个模型。
- provider-test 返回值显式包进 value 信封，修复测试连接成功却显示“连接失败”的问题。
- 浏览器实测：OpenCode Go 显示 2 个模型，测试显示“已连通 · deepseek-v4.1-flash”。
- 版本号升级到 0.1.2。

## 2026-12-16 第十一批：修复发送消息报错

- send 把 DS Bot 的 UUID requestId 转成 opencode 要求的 msg_ 前缀消息 ID（由 requestId 哈希派生，重试保持相同 ID）。
- 修复 opencode 返回 InvalidRequestError: Expected a string starting with \"msg_\" at [\"id\"] 的问题。
- 引擎实测：send 返回 ok=true 与 msg_ 开头的 messageId。
- 版本号升级到 0.1.3。

## 2026-12-16 第十二批：启动加载优化

- 启动时 state 不再阻塞等待 opencode 模型目录（原先最多等待 8 秒）；先用缓存立即返回，后台继续刷新目录。
- modelsKey 改为目录签名 + 默认模型，目录稍后加载完成后 UI 轮询能刷新模型列表（与 DS Bot host 语义一致）。
- 实测首屏 state 响应 182ms（原 ~8s），约 13 秒后模型目录自动补齐为 2 个模型。
- 这些改动随 0.1.3 一起发布。

## 2026-12-16 第十三批：使用 OpenCode Rune 图标并修复任务栏图标模糊

- 图标改为直接取用 OpenCode Rune 安装目录的 notification-icon.png，重新生成多尺寸 ICO（含 24/30/36/42 等任务栏/DPI 尺寸）与 UI 图标资源。
- 启动器在打开 Edge 应用窗口后通过 WM_SETICON 设置按窗口 DPI 尺寸加载的图标，解决 Edge 使用 favicon 缩放导致任务栏图标模糊的问题。
- 这些改动随 0.1.3 一起发布。

## 2026-12-16 第十四批：修复发送误报连接中断

- DS Bot 的 send 接口要求成功时返回布尔 true；引擎原先返回 {sessionId, messageId}，被客户端判定为「等待响应时连接中断/尚未确认是否送达」。
- 群聊与普通会话的 send 均改为返回 true；实测 send 约 39ms 返回 {"ok":true,"value":true}。
- 版本号升级到 0.1.4。
