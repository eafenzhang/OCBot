# 对接差距

DS Bot 的通道契约（`third_party/DS-Bot/ds-bot/src/host/channel.js`）共 **209 个 endpoint**。
引擎实现了 **16 个**。其余 193 个按「能不能接、值不值得接」分三档。

opencode 的能力清单来自它自己的 `openapi.json`（163 个路由），记为 `↔`。

## 已对接（16）

`state` `chat` `send` `stop-chat` `earlier` `models` `efforts` `notices`
`approval-answer` `answer-question` `dismiss-question` `new-part`
`create-bot` `update-bot` `delete-bot` `folder-list`

其中 `earlier` 与 `efforts` 是空实现：长会话翻页、推理强度选择还没做。

---

## 第一档：影响日常使用，opencode 有对应能力

| UI 能力 | 缺的 endpoint | opencode 侧 | 现状影响 |
| --- | --- | --- | --- |
| 发附件 / 拖文件 | `stage-file` `stage-image` `file-text` `file-download` | `fs/read` `fs/list` `blob` `media`，prompt 的 file part | 只能发纯文本 |
| 看图片 | `image` `view-reply` `markdown-image` | `experimental/media` `blob` | 图片附件无法显示 |
| 模型与 Provider 设置 | `providers` `provider-key` `provider-add` `provider-save` `provider-remove` `provider-models` `provider-detail` `chatgpt*` | `provider` `provider/{id}` `config` `credential` `auth/connect` `model/default` | 只能用第一个模型；API key 无处填 |
| 推理强度 | `thinking` `presets` `efforts`（空） | session `model.variant`、`experimental/flag` | 选择器是死的 |
| 用量统计 | `usage` `usage-summary` `run-stats` | `experimental/session/stats`，message 里的 tokens/cost | 看不到花了多少 token |
| 长会话翻页 | `earlier`（空） | `session/{id}/message` 分页 | 超过 200 条的消息看不到 |
| 中断与恢复 | `abandon-work` `resume-work` `cancel-work` `resume` `recover-session` | `session/{id}/interrupt` `revert` `compact` `session/active` | 只能停止，不能回退/恢复 |
| 子会话 / 分支 | `session-trace` `session-subagents` `session-mentions` | `session/{id}/fork` `context` `diff`，子 session | 子 agent 过程不可见 |
| 关卡片 / 偏好 | `dismiss-view` `set-prefs` | 本地状态 | 卡片关不掉，主题不持久 |

**建议顺序：附件 → 长会话翻页 → Provider 设置 → 用量/恢复。**

## 第二档：结构性能力，需要产品设计

| 能力 | 缺的 endpoint | opencode 侧 | 说明 |
| --- | --- | --- | --- |
| 群聊 / 多 Bot | `create-room` `update-room` `room-chat` `room-todo` `room-progress` `group-*` `delete-room` `stop-room-work` `resume-room-pause` | 多个 session 编排 | 需要定义「谁对谁说话」的规则 |
| Bot 管理 | `duplicate-bot` `set-main` `private-release` `avatar-*` `section-*` `set-flags` `bot-task-*` `bot-steer-queue` `bot-move-to-background` | session + 本地名册 | 名册已有，缺操作面 |
| Agent 管理 | `add-agent` `agent-chat` `agent-session` `agent-adopt` `agent-archive` `agent-rename` `remove-agent` | `agent` `agent/{id}` `session/{id}/agent` | 子 agent 编排 |
| 工作区 / 项目 | `folders` `folder-pick` `team-workspace` `changes-check` | `project` `vcs/*` `worktree` `location` | 现在只有工作目录同步 |
| 终端 | （无 DS Bot 端点，UI 有页面） | `pty` `shell` `experimental/session/{id}/terminal` | UI 的终端页空白 |
| 定时 / 后台任务 | `schedules` `schedule-*` `background-add` `background-picture` `set-chat-background` | `experimental/automation` `experimental/job` `session/{id}/background` | 产品级能力，工作量最大 |
| 记忆 | `memory-*`（10 个） | 无直接对应（AGENTS.md / skill 可承载） | 要自建存储与召回 |
| 技能 / 插件 | `skill`（UI 有 skill 页面） | `skill` `plugin` `plugin/check` `plugin/update` | 可较快接 |
| 浏览器 | `browser-frame` `browser-wait` `browser-result` `browser-takeover` `browser-give-back` `browser-stop` | `experimental/browser/tunnel` + Rune browser-pane | 依赖宿主的浏览器面板 |
| 语音 | `speech-catalog` `speech-prepare` `speech-transcribe` `speech-cancel` `speech-configure` | `experimental/voice/*` | 输入语音 |
| 联网搜索 | （UI 用 tool 卡片） | `websearch` `websearch/provider` | 目前取决于模型 |
| 会话导入导出 | `export` / `import`（UI 有入口） | `experimental/session/import` `export` | 迁移会话 |

## 第三档：DS Bot 自有服务，无 opencode 对应，已删除

> S1 已完成：这些页面与入口已从构建产物移除（`ui/features.json`），
> 引擎对相关端点返回 `bot/unsupported`。下面保留原始清单供对照。



`secret-*`（密钥库）、`connector-*`（第三方连接器）、`mail-*`（邮件）、`phone-*`（手机配对）、
`im-*`（IM 接入）、`api-*`（开放 API token）、`telemetry-*`、`diagnostics-*`、
`capability-*`、`update-check` `update-install` `dsh-update-install` `release-notes-claim`、
`local-agent-*`（DS Bot 托管本机 Claude/Codex CLI）。

这些要么是 DS Bot 云端产品的一部分，要么已被 opencode 取代（`local-agent-*` 就是我们自己）。
UI 上它们对应的页面应当**隐藏或置灰**，而不是点了报错。

## UI 上的表现

未实现的 endpoint 返回：

```json
{ "ok": false, "error": { "code": "bot/not-implemented", "message": "..." } }
```

引擎日志会记一行 `unimplemented endpoint`。所以判断「哪个按钮没接」最直接的办法是点一下、
看 `%TEMP%\ocbot-engine.log`。

<!-- contract-counts -->

| 项 | 数量 |
| --- | --- |
| DS Bot 契约端点 | 201 |
| 已对接 | 36 |
| 已删除（返回 `bot/unsupported`） | 63 |
| 未对接（返回 `bot/not-implemented`） | 102 |
