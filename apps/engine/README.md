# openbot-engine

把 opencode 的 HTTP/SSE 能力翻译成 DS Bot 的 `api/bot` 契约，并托管 UI 静态文件。

- 只监听 `127.0.0.1`。
- 端口由 OS 分配（`OPENBOT_PORT=0`）。
- stdout 只输出一行握手 JSON，其余日志走 stderr。

## 运行

```powershell
$env:OPENBOT_OPENCODE_URL = "http://127.0.0.1:4096"
$env:OPENBOT_OPENCODE_AUTH = "Bearer <password>"
$env:OPENBOT_UI_DIR = "D:\opencode\ui\dist"
bun run src/index.mjs
```

## 目录

```
src/index.mjs          启动、握手、信号
src/config.mjs         env 解析
src/http/server.mjs    路由、cookie、静态
src/http/envelope.mjs  ok/fail
src/routes/bot.mjs     POST /api/bot 分发
src/routes/feed.mjs    GET /api/bot/feed
src/routes/session.mjs GET /api/bot/session
src/routes/static.mjs  ui/dist
src/opencode/client.mjs opencode HTTP 客户端
src/domain/            团队状态与投影（待实现）
```

## 当前状态

骨架。`/api/bot` 对所有 endpoint 返回 `bot/not-implemented`，
`/api/bot/feed` 只发 `hello` 与心跳。