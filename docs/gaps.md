# 对接差距（DS Bot 0.4.12）

> 2026-12-15 核查。契约端点来自 `third_party/DS-Bot/ds-bot/src/host/channel.js`，
> 引擎处理器来自 `apps/engine/src/routes/bot.mjs`，opencode 路由来自 CLI 的
> `/openapi.json`（173 条路径，其中 `/api/*` 为服务端路由）。
> 另用渲染后的 `ui/dist` 与运行中的窗口点击核查了「界面上有入口、后端没接」的死入口。
> 运行 `node scripts/compare-contract.mjs --write` 会刷新文末计数。

## 契约总览

| 项 | 数量 |
| --- | --- |
| DS Bot 契约端点 | 201 |
| 引擎已对接（契约端点） | 36 |
| 引擎自定义扩展端点 | 29 |
| 已删除（返回 `bot/unsupported`） | 63 |
| 未对接（返回 `bot/not-implemented`） | 102 |

注：`provider-test`、`engine-settings-list`、`session-controls` 等 DSH 主机端点不在
channel 契约里，但界面仍会调用；未实现的同样落到 `not-implemented`，计入下一节。

---

## 一、保留界面里已有入口、后端还没接（先修这些）

核查时在运行窗口实测到的死入口（点击后出现 `OC Bot does not implement "..." yet`
或 `TypeError`）：

| # | 能力 / 入口 | 缺的端点 | 现状 | 接入方式 | 估时 |
| --- | --- | --- | --- | --- | --- |
| 1 | 外观 / 通用偏好保存 | `set-prefs` | 设置→外观改主题弹错误，偏好不生效 | 合并到 `team.json` 的 `prefs` 并广播；`state.prefs` 已返回 | 0.3 天 |
| 2 | 设置→通用整页崩溃 | 非契约：`dsBotApp.dataLocation` | `r.dataLocation is not a function`，整页显示「这个页面无法显示。」 | 在 `ui/src/bridge.js` 的 `dsBotApp` 补 `dataLocation`；`folders`/`team-workspace` 映射到 `team.json` 工作区 | 0.5 天 |
| 3 | 通用页 / Bot 设置的工作区、预设 | `folders` `team-workspace` `folder-pick` `presets` `engine-settings-*` | 页面调用后报未实现；预设下拉显示「无法加载预设列表。」 | `folders`/`team-workspace` 用现有 team 工作区；预设映射 opencode `/agent` 或隐藏该控件；DSH engine settings 行用 transform 裁掉 | 0.5–1 天 |
| 4 | 外观窗口背景图片 / Bot·群聊聊天背景 | `background-add` `background-picture` `set-chat-background` | 选择「图片」会调用未实现端点 | 图片存 `dataDir/backgrounds`，`background-picture` 返回 base64；聊天背景写 bot/room 字段 | 0.5 天 |
| 5 | 对话详情状态行 | `run-stats` | 每次打开详情抽屉日志报未实现，状态行空白 | 用 opencode message 的 turns/时间/token 计算 runs/speed/cache/context | 0.5 天 |
| 6 | 对话里的 Markdown / 工作区图片 | `markdown-image` | `WorkspaceImage` 显示失败占位 | 按 session 工作区读文件，返回 `{ mime, bytes }`（已有 workspace 路径校验） | 0.3 天 |
| 7 | 已发送文件卡片下载 / 图片读取 | `file-download` | 点下载/hover 文件卡调用分块下载，返回未实现 | 复用 workspace/staged 文件读取，按 `offset` 分块返回 `{ bytes, nextOffset, size }` | 0.5 天 |
| 8 | 思考时长标签 | `thinking` | 调用失败后静默，思考耗时显示缺失 | 从 message 的 reasoning part 起止时间求 `ms` | 0.2 天 |
| 9 | Bot 右键「复制一份」 | `duplicate-bot` | 点击后报未实现 | 复制 team 条目；会话用 `/session/{id}/fork` 或 export/import | 0.5 天 |
| 10 | 输入框「+ → 定时任务」 | `schedules` `schedule-*` | 入口仍在，点击后报未实现（侧栏定时任务已裁） | 映射 opencode `/experimental/automation`（CRUD + pause/resume/run）或先隐藏入口 | 1–2 天 |
| 11 | 听写 / 语音对话按钮 | `speech-catalog` `speech-prepare` `speech-transcribe` `speech-configure` `speech-cancel` | 麦克风/语音按钮仍在 | 映射 opencode `/experimental/generate/speech`、`transcription` 或隐藏按钮 | 1 天 |
| 12 | Provider 详情「测试」/ 添加自定义 Provider | `provider-test` `provider-add` `provider-models` `chatgpt-*` | 点「测试」弹未实现；只有 key 可改 | `provider-test` 可先用 opencode 实际请求验证；自定义 Provider 写 `config`（PATCH /experimental/config） | 1–2 天 |
| 13 | 账户菜单「经典 Agent 模式」 | 非契约：`add-agent` `engine-classic-sessions` 等 + `session-trace` `session-subagents` `session-fork` `stop-agent` `stop-subagent` | 一点就进入 DSH Agent 新会话并显示 `does not implement "add-agent" yet` | 先隐藏「经典 Agent 模式」菜单项；若要保留则把 classic adapter 映射到 opencode session（工作量大） | 0.2 天隐藏 |
| 14 | 其他残留入口 | `assert` | 账户菜单「用量」「插件」打开的是设置概览；Bot 设置里「隐私」「编辑 Bot 形象」「电脑操控」「聊天背景」等仍会触发 removed/not-implemented | 按 `ocbot-features.mjs` 继续裁剪或把入口改到已有页面（如用量→关于 OC Bot） | 0.5 天 |
| 15 | Bot 设置「工作文件夹」 | `folders` `folder-pick` | 显示「总工作区」，点击调用未实现 | 同 #3；`folder-pick` 可由 launcher 提供原生目录选择或改用现有工作区选择 | 0.5 天 |
| 16 | 0.4.12 新增端点 | `session-fork` `folder-mkdir` `stop-subagent` | 契约新增，尚未实现 | fork 走 opencode `POST /api/session/{id}/fork`；mkdir 走工作区 fs；stop-subagent 用子会话 interrupt | 0.5–1 天 |

---

## 二、opencode 已有接口、界面还没有入口（可以直接加的新功能）

| 能力 | opencode 接口 | 说明 | 估时 |
| --- | --- | --- | --- |
| 会话分支 | `POST /session/{id}/fork` | 从某轮开分支；同时可补 `session-fork` | 0.5 天 |
| 会话导入 / 导出 | `GET /experimental/session/{id}/export`、`POST /experimental/session/import` | 备份、迁移、复制 Bot 会话 | 1.5 天 |
| 分支与 worktree | `GET /vcs/status`、`/vcs/branch`、`/vcs/diff`、`/vcs/init`、`GET/POST/DELETE /worktree` | 改动抽屉头部显示当前分支；worktree 列表/创建/切换 | 1 天 |
| 上下文用量与指令 | `GET /session/{id}/context`、`/experimental/session/{id}/context/usage`、`/experimental/session/{id}/instructions/entries` | 详情/状态栏显示上下文占用、缓存、指令条目 | 0.5 天 |
| 记忆权限规则 | `GET/PATCH/DELETE /permission/saved`、`GET /permission/request` | 管理「总是允许」规则，集中处理待审批 | 0.5 天 |
| 会话收件箱 / 排队消息 | `GET/PATCH/DELETE /session/{id}/inbox` | 运行中排队/引导消息的查看、改写、删除 | 0.5 天 |
| 激活技能 | `POST /experimental/session/{id}/skill` | 把已列出的技能挂到当前会话，而不只是展示列表 | 0.3 天 |
| MCP 管理 | `GET/PUT/DELETE /mcp`、`POST /experimental/mcp/{server}/connect|disconnect` | 现在只有只读列表；可新增连接/断开/增删 | 0.5 天 |
| 工作区文件搜索 / 写入 | `GET /fs/find`、`POST /experimental/fs/write`、`GET /experimental/fs/watch` | 右侧工作区目前只读；补搜索、编辑保存 | 0.5 天 |
| 定时任务 / 后台任务 | `/experimental/automation`（GET/POST/PATCH/DELETE/pause/resume/run）、`GET /experimental/job`、`POST /experimental/job/{id}/cancel` | 可替换/恢复定时任务入口，显示后台任务 | 1–2 天 |
| 图片/视频/语音生成 | `/experimental/generate/image`、`/video`、`/speech`、`/transcription`、`/experimental/generate/video/{id}` | 需产品决定入口和计费；也可先用于听写/朗读 | 2 天 |
| 自定义 Provider / 凭证 / 集成 | `GET /provider`、`GET /provider/{id}`、`/integration`、`/credential`、`PATCH /experimental/config` | 解锁「添加服务商」、OAuth/外部登录、模型列表拉取 | 1.5 天 |
| 默认模型 | `GET /model/default` | 设置里显示/解释当前默认模型 | 0.2 天 |
| 联网搜索 | `GET /websearch/provider`、`POST /websearch` | 设置里选择搜索 Provider（对应之前裁掉的联网搜索页） | 0.5 天 |
| 产物 / 媒体 | `/experimental/artifacts`、`/experimental/blob`、`/experimental/media/{hash}` | 生成结果的预览/下载 | 1 天（可选） |
| 远程机器 | `/experimental/machine/*` | backlog #17，产品级设计 | 3–5 天 |

---

## 三、明确不做或暂缓

- **DS Bot 云端 / 第三方产品面**：`secret-*`、`connector-*`、`mail-*`、`phone-*`、`im-*`、`api-*`、
  `telemetry-*`、`diagnostics-*`、`capability-*`、`chatgpt-*`、`deepseek-services*`、
  `local-agent-*`、`browser-*`（浏览器面板）、`computer-*`。上游 0.4.12 已移除
  `diagnostics-*`、`telemetry-*`、`phone-pair/remove/set` 等 12 个契约端点。
- **记忆 `memory-*`（11 个）**：opencode 没有对应存储；若要接，建议用 `AGENTS.md`/`skill`
  或自建本地存储，需要单独设计。
- **DS Bot 团队调度协议**：`task-*`、`goal-*`、`exchange*`、`bot-task-*`、`bot-steer-queue`、
  `bot-move-to-background`、`abandon-work`/`cancel-work`/`resume-work`、`recover-session`、
  `group-relay-replies`。上游 0.4.9 已删掉 paused-work 卡片；opencode 没有对应协议。
- **子会话**：opencode `Session.Info` 有 `parentID`，可以从 `GET /session` 聚合子会话；但当前
  实例统计子代理为 0，价值有限，待有真实子会话数据再做。
- **隐私 Bot / 头像库 / 电脑操控 / 定时任务旧模型**：对应 `private-release`、`avatar-*`（已删除）、
  `computer-*`、`schedules` —— 除非决定重做入口，否则从界面去掉。

---

## 四、非契约的交付项（与 opencode 无关）

- 托盘图标、单实例聚焦、更新渠道（stable/beta）、增量更新、代码签名（backlog #11–#15）
- i18n / 无障碍补全（backlog #19）
- 插件模式 PTY（#20，插件用 Node，无 Bun.Terminal）

---

## UI 上的表现

未实现的 endpoint 返回：

```json
{ "ok": false, "error": { "code": "bot/not-implemented", "message": "..." } }
```

引擎日志会记一行 `unimplemented endpoint`。判断「哪个按钮没接」最直接的办法是点一下、
看 `%APPDATA%\OCBot\engine.log`。

<!-- contract-counts -->

| 项 | 数量 |
| --- | --- |
| DS Bot 契约端点 | 201 |
| 已对接 | 36 |
| 已删除（返回 `bot/unsupported`） | 63 |
| 未对接（返回 `bot/not-implemented`） | 102 |
