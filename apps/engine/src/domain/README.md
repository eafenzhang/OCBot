# domain/

团队语义与投影层。骨架阶段为空，按以下顺序实现：

1. `team.mjs` — Bot / Room / prefs 的持久化（JSON + 原子 rename），
   `botId ↔ sessionId` 索引。
2. `project.mjs` — opencode message/part → DS Bot durable 事件
   （`user/message`、`assistant/message`、`assistant/attempt`、`compaction/summary`）。
3. `sessions.mjs` — `chat` / `earlier` 分页、turn 拼装、`new-part`。
4. `feed.mjs` — 把 opencode `/event` 归一化成 feed 事件，并接到 `routes/feed.mjs` 的环上。
5. `attachments.mjs` — `stage-image` 的 30 分钟暂存与 MIME 校验。

约束：

- 不 import `opencode/client.mjs` 之外的网络代码。
- 不复制消息正文进 `team.json`；会话内容只存在于 opencode。
- 所有时间戳用毫秒整数；所有 id 用 opencode 原始字符串。