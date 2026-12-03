# api/bot ↔ opencode 映射

> 依据：`DS-Bot/ds-bot/src/host/channel.js`（209 个 case）、
> `DS-Bot/ds-bot/src/client/api.js`（调用约定）、
> opencode 服务文档（`/session/*` 路由表）。
> 具体 DTO 字段需在锁定 opencode 版本后用真实响应校准。

## 1. 调用约定

```http
POST /api/bot
Content-Type: application/json

{ "endpoint": "<name>", "payload": { ... } }
```

```json
{ "ok": true, "value": { } }
{ "ok": false, "error": { "code": "bot/invalid", "message": "…" } }
```

- HTTP 状态恒 200；`fetch` 层失败（网络/非 200）由 UI 显示为 `NETWORK`。
- `value` 的形状由 endpoint 决定，UI 直接消费；不做二次包装。
- 只读 endpoint 在只读模式下也允许；其余返回 `bot/read-only`。

## 2. endpoint 分层

| 层 | 数量 | 内容 |
| --- | --- | --- |
| MVP（P1） | 19 | 会话读写、模型、停止、审批、提问、附件、Bot 增删改 |
| 团队（P2） | ~45 | roster、群聊、未读、Bot 设置、外观、usage |
| 完整（P3） | ~85 | 记忆、日程、任务、技能、连接器、工作区面板、浏览器面板 |
| 不做 | ~60 | mobile / phone / IM / 远程 API / 密钥保险库 / computer-use / 遥测 |

MVP 清单（全部来自实际 `case`）：

`state`、`chat`、`earlier`、`send`、`stop-chat`、`models`、`efforts`、
`approval-answer`、`answer-question`、`dismiss-question`、`new-part`、
`create-bot`、`update-bot`、`delete-bot`、`create-room`、`room-chat`、
`stage-image`、`folder-list`、`notices`。

## 3. MVP 映射表

| api/bot | 入参要点 | opencode | 备注 |
| --- | --- | --- | --- |
| `state` | `{ locale?, since?, models?, live? }` | `GET /session`、`GET /config/providers`、`GET /app` | 组装 `{ revision, bots, rooms, prefs, models, live }`；`since` 命中时返回 `unchanged` |
| `chat` | `{ botId, cursor?, steps? }` | `GET /session/{id}/message` | 分页取消息并投影为 turn |
| `earlier` | `{ sessionId, cursor? }` | `GET /session/{id}/message`（向上翻页） | 与 `chat` 共用投影器 |
| `send` | `{ sessionId, text, images[], files[], requestId?, mode }` | `POST /session/{id}/prompt` | `mode='steer'` 时用 inbox/中断后重发；`requestId` 做去重 |
| `stop-chat` | `{ botId }` | `POST /session/{id}/interrupt` | botId → 当前前台 session |
| `models` | `{}` | `GET /config/providers`、`GET /provider` | 返回 `{ modelsKey }`，真实列表随 `state` 下发 |
| `efforts` | `{ ref }` | 模型元数据（variants/reasoning） | 无对应时返回 `{ efforts: [] }` |
| `approval-answer` | `{ sessionId, requestId, decision }` | `POST /session/{id}/permission/{requestID}/reply` | decision → `allow/deny/always` |
| `answer-question` | `{ sessionId, formId, answer }` | `POST /session/{id}/form/{formID}/reply` | opencode 的 form 即 DS Bot 的提问卡 |
| `dismiss-question` | `{ sessionId }` | `POST /session/{id}/form/{formID}/reject`（或 reply 空） | 仅关闭本地卡片时不必调后端 |
| `new-part` | `{ botId, sessionId? }` | `POST /session` + 团队索引 | 新会话段；旧段保留可回看 |
| `create-bot` | `{ name, role, model?, instructions? }` | `POST /session`（title）+ team store | 返回完整 bot 记录 |
| `update-bot` | `{ botId, patch }` | `PATCH /session/{id}`（title）+ team store | 模型/权限变更走 `POST /session/{id}/model` |
| `delete-bot` | `{ botId }` | `DELETE /session/{id}` + team store | 级联删除其所有 session 索引 |
| `create-room` | `{ name, members[] }` | `POST /session`（title）+ team store | 群聊没有原生对应，engine 维护成员表 |
| `room-chat` | `{ roomId, cursor? }` | 汇总各成员的 room session 消息 | 投影为群聊 turn |
| `stage-image` | `{ dataUrl, name? }` | 暂存到 `<data>/staging` | `send` 时转成 file part |
| `folder-list` | `{ path? }` | 本地文件系统 | 仅目录，限制在用户 home 内 |
| `notices` | `{}` | 引擎内部 | 更新提示、迁移提示等 |

## 4. 事件映射

### 4.1 opencode `/event` → feed

| opencode 事件 | feed 事件 | 说明 |
| --- | --- | --- |
| 连接建立 | `hello` | 带 `boot`、`feedSeq`、`revision` |
| `session.created` / `session.deleted` | `revision` | 团队结构变化 |
| `session.updated`（title/agent） | `live` | 不改变 revision |
| `message.updated` | `message` | 该 session 的 chat 多了一条 |
| `message.part.updated`（text/reasoning） | `stream` | `start`/`delta`/`end` |
| `session.idle` | `stream`（end） | 一轮结束 |
| `permission.asked` / `permission.replied` | `live` + state | UI 重新拉 `state` 显示审批条 |
| `session.compaction.*` | `live` | 压缩进度 |
| 断线 | `lost` | UI 进入退避重连 |

### 4.2 opencode message/part → session-follow 帧

DS Bot UI 认识的 durable 事件类型（`ds-bot/src/client/session-log.js`）：

- `user/message`
- `assistant/message`
- `assistant/attempt`
- `compaction/summary`

投影规则：

| opencode part | DS Bot 事件 | 字段 |
| --- | --- | --- |
| `text`（role=user） | `user/message` | `{ id, turn, text, images }` |
| `text`（role=assistant） | `assistant/message` | `{ id, turn, content: [{type:'text',text}] }` |
| `reasoning` | `assistant/message` 的 thinking block | 保留时长用于 `thinking` |
| `tool`（pending/running） | `assistant/attempt` | `{ callId, name, input, state }` |
| `tool`（completed/error） | `assistant/message` 的 tool result | `{ callId, output, isError }` |
| `step-start` / `step-finish` | `assistant/attempt` 边界 | 用于 turn 计数 |
| 压缩摘要 | `compaction/summary` | `{ compactionId, summary }` |

实现位置：`apps/engine/src/domain/project.mjs`。

## 5. 流式回复

opencode 的 assistant 文本以 part delta 到达。UI 侧需要的是
`assembleAssistantStream` 可消费的块序列（DSH 的 `assistant-stream` 包）。

两条路线：

1. **依赖 npm 包**（推荐先做）：UI 已经 import
   `@deepseek-ai/dsh-llm/assistant-stream`，版本锁定在 DS-Bot 的 `package.json`。
   引擎只需发出形状正确的 delta 帧。
2. **本地实现**：把该包的装配逻辑移植到 engine，UI 改为消费纯 JSON。
   只有在无法接受该依赖时才做。

## 6. 未映射 / 明确不支持

| 类别 | endpoints | 处理 |
| --- | --- | --- |
| 远程与移动 | `remote`、`phone-*`、`im-*`、`api-token-*` | `bot/refused`（"not available in Open Bot"） |
| 密钥保险库 | `secret-*` | `bot/refused`；provider key 交给 opencode |
| 浏览器自动化 | `browser-*` | `bot/refused`（Rune 的 browser-pane 不是给 Bot 用的） |
| 计算机使用 | `computer` 相关 | `bot/refused` |
| 遥测 | `telemetry-*` | 空实现，返回成功 |
| 更新 | `update-*`、`dsh-update-install` | 交给壳的更新器 |
| 记忆 / 学习 / 日程 | `memory-*`、`learning-*`、`schedule-*` | P3，先 `bot/refused` |

## 7. 兼容性策略

- **以 UI 调用点为准**：不追求 209 个 endpoint 全实现，只实现「当前界面会走到」的。
- **未知 endpoint 不崩溃**：统一返回 `bot/refused`，并在 stderr 记一条 `unknown-endpoint`。
- **字段只增不减**：投影器输出的字段是 UI 的契约，删除字段视为破坏性变更。
- **版本探测**：启动时记一条 `opencode version` 到日志；不匹配已知范围时只警告。
