# 群聊设计

> 状态：设计稿，未实现。依据 `third_party/DS-Bot/ds-bot/src/host/constants.js` 里群聊的既有语义，
> 结合 OC Bot 只有 opencode 会话这一种运行时的事实。

## 0. 结论

- **群聊 = 一份群日志 + 每个成员各自的会话**。引擎负责“谁在第几轮说话”，不引入新的运行时。
- 两种模式：`everyone`（轮流）与 `admin`（管理员点将），**默认 `admin`**。
- 成员上限 12，单轮发言预算 6 次，串行执行，单轮总时长上限 10 分钟。
- 群消息存引擎自己的日志，不写进任何 Bot 的 opencode 会话——否则模型会看到别的 Bot 的历史。

## 1. 为什么不直接用 opencode 的子 agent

opencode 的子 agent 是“一个会话内部的委派”，没有“多个长期人格 + 共享群历史 + 谁在对谁说话”的概念。
DS Bot 的群聊语义（管理员、@点名、发言顺序、群待办）需要引擎自己保存，不能靠 opencode 的会话树模拟。

## 2. 数据模型

`team.json` 新增 `rooms[]`：

```json
{
  "id": "room_ab12cd",
  "name": "重构小组",
  "adminId": "bot_4f2a",
  "members": ["bot_4f2a", "bot_9c1e"],
  "mode": "admin",
  "notice": "",
  "createdAt": 1796400000000
}
```

- `members` 里每个 Bot 已有自己的 `sessionId`，群聊复用它们，不新建会话。
- 群没有自己的 opencode 会话：opencode 的会话一写入就会跑模型，而群日志只是记录。

群日志 `rooms/<roomId>.jsonl`，每行一条：

```json
{ "seq": 12, "turn": 3, "kind": "user" | "bot" | "system",
  "botId": "bot_9c1e", "name": "Reviewer", "text": "…", "at": 1796400001000,
  "replyTo": 11, "error": false }
```

`seq` 单调递增，UI 的 `group-rows` 按它分页；`turn` 用来把一轮里的多条回复归组。

## 3. 一轮（turn）怎么走

一次 `room-chat` 开一轮。同一房间同一时刻只允许一轮，正在进行时新消息进入队列。

### everyone

```
写 user 行
for member in [admin, 其余成员（按加入顺序）]:
    提示该成员：群名、成员列表、最近 20 条群消息、本轮用户消息、本轮此前成员的回复
    等它回一条，写 bot 行
写 turn 结束标记
```

- 串行：后说的成员能看到先说的本轮回复。
- 用户消息里 `@某人` 时，只叫被点名的人（其余跳过）。

### admin

```
写 user 行
提示 admin：群名、成员列表、最近 20 条群消息、本轮用户消息
        + 规则：“需要别人参与就用 @名字 点名；不要复述别人的话”
写 admin 的 bot 行
从 admin 的回复里解析 @名字 → 队列（去重，最多 6 个）
for member in 队列（串行）:
    提示该成员：本轮上下文 + “你被 X 点名，只回一条”
    写 bot 行
    从它的回复里解析新的 @ → 追加队列（深度 ≤ 2）
写 turn 结束标记
```

- 无 admin 的群退化为 `everyone`。
- 点名解析只在回复正文里做，`@` 后面必须匹配成员名（不区分大小写）。

### 停止

`stop-room-work` 停掉本轮剩余成员；已发出的回复保留，turn 标记为 `stopped`。

## 4. 给成员的提示长什么样

```
你在群聊「重构小组」里，成员：Main Bot（管理员）、Reviewer。
最近的群消息：
[1] 用户：把 engine 的日志改成结构化
[2] Reviewer：我建议先看 http 层
本轮用户：按 Reviewer 说的做，先给方案
你是 Reviewer。只回一条，不要重复别人说过的内容，不要调用工具除非必要。
```

- 上下文只带最近 20 条，避免每轮重新读全量历史。
- 不把群日志写进成员的会话；每条提示是一次独立 prompt（成员的会话里会留下这些提示，这是可接受的：
  它们就是该成员“在群里说过的话”）。

## 5. 失败与边界

| 情况 | 处理 |
| --- | --- |
| 成员报错 | 群日志写 `error` 行，继续下一个成员 |
| 成员超时 | 每成员 120 秒，超时记错误行 |
| 单轮超时 | 10 分钟，强制结束并标记 `stopped` |
| 引擎重启 | 未结束的 turn 在下次加载时标 `interrupted`，不自动续跑 |
| 无限委派 | 深度 ≤ 2、预算 ≤ 6 |
| 群成员过多 | 上限 12，创建时拒绝 |
| 同一 Bot 在多个群 | 各自的会话互不影响 |

## 6. API 映射

| 端点 | 引擎行为 |
| --- | --- |
| `create-room` | 校验成员、admin 属于成员、模式合法；写 `room_*`，返回 room |
| `update-room` | 改名字 / 公告 / 模式 / 增删成员（增删不删会话） |
| `delete-room` | 删房间与日志；成员的会话保留 |
| `room-chat` | 按 §3 开一轮；返回 `{ roomId, turn }` |
| `group-rows` | 读群日志分页：`{ roomId, from, to, anchor }` → `{ rows, open, speaking }` |
| `room-progress` | 当前轮中各成员状态：`waiting / speaking / done / failed` |
| `stop-room-work` | 停止本轮剩余成员 |
| `stop-member-work` | 只停某个成员 |
| `room-todo` | 群待办：`add / check / remove / clear`，最多 100 条 |
| `group-search` | 群日志关键字搜索（P3） |

## 7. UI 需要什么

- `state.rooms`：`{ id, name, admin, members, mode, notice, sessionId?, parts?, lastAt }`
  （客户端已在读这些字段：`admin` `members` `mode` `name` `notice` `ownParts` `parts`）
- 侧栏出现群组行；点进去是群聊视图，复用现有的 group 组件。
- 重新启用两处目前被隐藏的入口：
  - `new-chat.js` 的「创建群聊」
  - 设置 → 团队 → 群聊页（`features.json` 里从 `removed` 移回）
- 群成员管理：从 Bot 列表选成员，指定管理员。

## 8. 分阶段

| 阶段 | 范围 | 估时 |
| --- | --- | --- |
| **P1** | `everyone` 模式、群日志、群会话显示、停止、创建/删除房间 | 3–4 天 |
| **P2** | `admin` 模式、`@点名`、预算与深度限制、`room-progress` | 3 天 |
| **P3** | `room-todo`、`group-search`、群公告 | 2 天 |
| **P4** | 头像、重命名、成员顺序、`everyone` 的并行优化 | 2 天 |

P1 结束即可用：两个 Bot 在群里各回一句，用户能看到完整的一轮。

## 9. 验收

1. 两个 Bot 的群，`everyone` 模式下用户说一句，两条回复按顺序出现。
2. `admin` 模式：只有管理员回；管理员 `@Reviewer` 后 Reviewer 才回。
3. 管理员一次点名 10 个 → 实际只跑 6 个（预算）。
4. 一轮进行中点停止 → 不再产生新回复，turn 标记 `stopped`。
5. 引擎重启后进行中的轮次显示为 `interrupted`，不自动重跑。
6. 群待办勾选后重启仍在。

## 10. 不做

- **无人触发不互相聊天**：群只在用户发消息时开一轮，没有“Bot 自己找话题”。
- **不共享会话**：成员不会看到彼此与用户的私聊历史。
- **不做跨群转发**：一个群的消息不会自动进入另一个群。

## 11. 开放问题

1. 成员回复是否要带上各自的工具调用卡片？（建议：只带文本，工具过程留在成员自己的会话里）
2. 群里的写入操作是否需要逐次审批，还是沿用各 Bot 自己的权限设置？
3. 多 Main Bot 时管理员如何选择？（建议：创建时指定，默认第一个 Main Bot）
4. 成员在群里花掉的 token 是否要单独统计？（依赖尚未实现的用量台账）

## 12. 实现状态（2026-12-04）

**已实现：后端 P1**（`apps/engine/src/domain/rooms.mjs`）

- 房间存在 `team.json` 的 `rooms[]`；群消息写 `<data>/rooms/<roomId>.jsonl`
- `everyone` 模式的轮次：管理员先回，其余成员按加入顺序串行回复，每个成员能看到本轮此前的回复
- 端点：`create-room` `update-room` `delete-room` `room-chat` `group-rows` `room-progress`
  `stop-room-work` `stop-member-work`；`send` / `stop-chat` 收到房间 id 时转给房间
- `state.rooms` 已输出客户端读取的字段

实测（两个 Bot）：

```
rows: [user] 用一句话说：这个群的职责是什么？
       [bot Main Bot] 负责统筹、执行与审查代码重构方案…
       [bot Helper]   从审查视角看，这个群的职责是严守架构边界…
```

**未实现：群聊的界面渲染**

Bot 模式的群聊视图不是普通会话：它从房间会话的 follow 里读 `group_relay` 工具调用，
再用其中的 range 去 `group-rows` 拉每一轮的行。我们的房间没有真实会话，也没有这个工具调用，
所以界面只显示：

```
更早的消息没加载出来 · 重试
用一句话说明这个群的职责   ← 停在“发送中…”
```

（后端的两条回复其实已经写好，`group-rows` 能查到。）

**下一步（P1.5）**：让房间拥有一个真实会话，并在每轮把 `group_relay` 形状的调用写进该会话
（opencode 的 `POST /session/{id}/synthetic` 可能可用），使现有群聊视图无需改动即可渲染。
在完成前，“创建群聊”入口保持隐藏——进去只会看到空对话。

### P1.5 尝试记录（同日）

已实现：房间的 `api/bot/session?id=<roomId>` 会返回合成的 follow 事件——每轮一条
`turn/start` + `user/message` + 名为 `group_relay` 的 `tool/call` 与 `tool/result`
（结果为 `{"from":<首行 seq>}`）；`group-rows` 的 `open`/`active` 随该轮是否仍在回复变化。
直接请求该接口可以看到完整快照。

**但它没有解决问题**：打开群聊时，窗口**根本不请求** `session?id=<roomId>`（网络面板里只有
`POST /api/bot` 与 Bot 会话的 follow），所以合成事件无处渲染，界面仍是
「更早的消息没加载出来」。

结论：Bot 模式的群聊渲染不是“缺数据”，而是**客户端只对 Bot / Agent 会话建立 follow**，
房间要用另一条路径（或改客户端），下一步需要先定位 `main.js` / `session-chat.js` 里
follow 的开启条件，而不是继续在后端造事件。

当前状态：入口保持隐藏，后端与合成流保留（不影响其它功能），测试房间与 Bot 已清理。

### P1.5 结果：群聊已能渲染

根因不是 follow，而是读的端点用错了：

- 群聊记录走 **`room-chat`（读）**，不是 `group-rows`；发送走 `send`（认房间 id）
- 行必须带 `kind: 'bot'`（成员发言）或 `kind: 'user'`，并带 `id`
- 群聊刷新靠 **feed 的 `room` 事件**（`{ roomId }`），不是 `live`

修好后实测：

```
[user] 一句话：这个群负责什么？
[bot Main Bot 管理员] 本群由我（Main Bot）主导统筹与核心决策…
[bot Helper] 我（Helper）专门负责具体执行、查资料与辅助验证…
```

第二轮从输入框发送也正常追加。

**已知小问题**：从输入框发送时，乐观插入的用户气泡在服务端行到达后不会自动消失，
会短暂出现两条（一条停在「发送中…」），重新打开会话即恢复。属于客户端的主动
消息匹配逻辑，未在本轮处理。

入口：「新建群聊」已恢复。

### P2 结果：admin 模式与 @点名

- `admin` 模式：普通消息只有管理员回答
- 用户消息里 `@成员` → 只叫被点名的成员（不经过管理员）
- 管理员的回复里 `@成员` → 引擎解析后依次叫该成员（深度 1，单轮总调用上限 7 次）
- 成员名按最长匹配（`@Main Bot` 不会误匹配 `@Main`）

实测（两个全新 Bot Alpha/Beta，`admin` 模式）：

```
轮1  你：一句话：这个群负责什么？
     Alpha：这个群负责群里日常管理和事务协调…
轮2  你：@Beta 用一句话说明你负责什么
     Beta：我负责把群规和成员安排落实为具体执行…
轮3  你：请点名 Beta，让它用一句话说说自己的工作。
     Alpha：@Beta 请用一句话说说你自己的工作。
     Beta：我负责把群里定下的事排期、分派到人，并跟进到闭环。
```

待办：管理员未点名时的 `admin-passed` 提示、群待办（P3）、群搜索（P3）。

### P3 部分：群搜索、群设置页、群待办

- **群搜索**：`group-search` 实现，房间内 `Ctrl+Shift+F` 打开，按关键字返回命中（新→旧），
  每条带作者、时间、上下文各一条，支持 `before` / `offset` 分页。实测 2 条命中并高亮关键字。
- **群设置页**：从构建中恢复（`groups` 页面与 `GroupSettingsForm`）。设置 → 团队 → 群聊：
  改名、群公告、回答模式（管理员主持 / 所有人）、成员与管理员调整、聊天背景、置顶/隐藏、删除群聊。
  实测切换「所有人」后 `state.rooms[0].mode` 变为 `everyone`。
- **群待办**：`room-todo` 实现（添加/勾选/移除/清空），`state.rooms[].todos` 已输出；
  UI 的待办区块在有待办时显示。

仍缺：管理员未点名时的提示事件（`admin-passed`）、群待办入口按钮（目前只能由接口/Bot 添加）。