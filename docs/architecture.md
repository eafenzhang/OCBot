# 架构

> 状态：设计稿（骨架阶段）。文中所有 `TODO` 为实现入口，不代表已实现。

## 1. 目标

把 DS Bot 的界面与交互（Bot 团队、群聊、会话、设置）搬到 opencode 的 agent 运行时之上，
交付一个可安装的桌面应用 **Open Bot**。

约束：

- 复用 Rune 原生壳，不做 Electron，不做纯 Web。
- 复用 DS Bot 现有 React UI，不重写界面。
- 不修改 `third_party/` 中的上游源码。
- 第一阶段只覆盖「一个 Bot 的一个会话能发消息、流式回复、停止、审批」的竖切。

## 2. 分层

```
┌──────────────────────────────────────────────────────────────────────────┐
│ L1  apps/shell  (Rust, Rune)                                             │
│   window / tray / menu / shortcuts / updater / dialogs / single-instance  │
│   依赖: crates/openbot-surface, crates/openbot-engine-host                │
├──────────────────────────────────────────────────────────────────────────┤
│ L2  crates/openbot-surface                                               │
│   browser-pane::BrowserHost 的薄封装；一页 = 整个 UI                      │
│   依赖: rune, browser-pane                                               │
├──────────────────────────────────────────────────────────────────────────┤
│ L3  browser-pane CEF sidecar  ── 独立进程，按需下载/校验                   │
│   加载 http://127.0.0.1:<engine>/                                        │
├──────────────────────────────────────────────────────────────────────────┤
│ L4  apps/engine  (Bun, ESM)                                              │
│   · 静态托管 ui/dist                                                     │
│   · POST /api/bot            兼容分发器                                  │
│   · GET  /api/bot/feed       SSE：团队级增量                              │
│   · GET  /api/bot/session    SSE：单会话 follow                          │
│   · team store / seq 环 / 会话映射 / 附件暂存                            │
├──────────────────────────────────────────────────────────────────────────┤
│ L5  opencode serve  (上游，未修改)                                        │
│   /session /session/{id}/message /session/{id}/prompt /event ...          │
└──────────────────────────────────────────────────────────────────────────┘
```

依赖方向严格单向。L4 只通过 HTTP/SSE 与 L5 通信，不 import opencode 的代码；
L1 只通过进程边界与 L4 通信。

## 3. 进程模型

| 进程 | 谁启动 | 生命周期 | 备注 |
| --- | --- | --- | --- |
| `openbot.exe` | 用户 | 应用主进程 | Rune 单实例 |
| `opencode serve` | 壳（既有的 `opencode-servers` sidecar 机制） | 随壳 | detached，独立端口 + 随机密码 |
| `openbot-engine` | 壳（`crates/openbot-engine-host`） | 随壳 | 端口由 OS 分配 |
| CEF / browser-engine | `browser-pane` | 懒启动 | 首次使用可能触发下载 |
| Office / 其他 Rune sidecar | 不用 | — | 本项目不启用 |

### 启动时序

```
shell
  ├─ 1. 读取配置（数据目录、UI 目录、日志级别）
  ├─ 2. 复用 Rune 的 opencode-servers 状态机：探测 → 启动 → 健康检查
  │     拿到 { base_url, auth }
  ├─ 3. spawn openbot-engine，传入
  │     OPENBOT_OPENCODE_URL / OPENBOT_OPENCODE_AUTH
  │     OPENBOT_DATA_DIR / OPENBOT_UI_DIR / OPENBOT_TOKEN
  │     OPENBOT_PORT=0 / OPENBOT_SUPERVISED=1
  ├─ 4. 读 engine stdout 的一行握手：
  │     {"type":"ready","port":51234,"pid":1234}
  ├─ 5. GET /healthz 轮询（≤15s，指数退避）
  ├─ 6. browser-pane 创建 tab：http://127.0.0.1:<port>/?token=<one-shot>
  └─ 7. engine 校验 token → Set-Cookie → 302 /
```

失败处理：

- engine 启动超时 → 壳显示原生错误页（Rune 既有 `EngineStatus::Failed` 模式），提供重试。
- 壳退出 → 关闭引擎 stdin；引擎在 `OPENBOT_SUPERVISED=1` 下读到 EOF 即自杀，
  避免孤儿进程（本地直接运行时该变量为空，不会误退）。
- opencode 未就绪 → engine 仍然启动，`/healthz` 返回 `{"opencode":false}`，
  `api/bot` 返回 `bot/unavailable`；UI 进入 DS Bot 既有的断线重连态。
- engine 崩溃 → 壳重启它（最多 3 次，指数退避），CEF 页面由 `feed` 的 `lost` 事件驱动重连。

### 端口与鉴权

- 只监听 `127.0.0.1`，端口 `0` 由内核分配，避免冲突。
- engine 生成 32 字节随机 token；shell 通过环境变量传入，engine 写 cookie。
- opencode 自己的密码由 Rune 的 `opencode-servers` 生成并通过 `Authorization` 传递，
  engine 不落盘。
- 静态资源允许匿名读取（仅同机可达）；`/api/bot*`、`/internal/*` 必须带 cookie。

### 第二种宿主：Rune 插件（可选）

除了自建壳，同一套 engine + UI 还可以作为 **Rune 插件** 运行：插件用 `Process.Spawn`
启动引擎，用 `AddWindow` + `ui.embed` 显示 UI。它不需要任何 Rust 代码，适合
P1 验证与「已安装 Rune 用户」的轻量入口。

两者的边界完全一致：UI 仍然只调 `api/bot` 三接口，引擎仍然只连 opencode。
差异只在宿主：主窗口 vs 辅助窗口、自有更新器 vs 随 Rune 升级。

完整能力依据、约束与对比见 `docs/plugin-mode.md`。骨架在 `plugins/openbot/`。


## 4. 为什么需要兼容引擎

DS Bot UI 只认三个接口，但这些接口承载的是「团队」语义，不是「会话」语义：

| DS Bot 概念 | opencode 概念 | 差距 |
| --- | --- | --- |
| Bot（长期身份 + 配置） | Session（一次对话） | Bot 有名字、角色、模型、权限；Session 没有 |
| Bot 的 chat Session | Session | 近似，可直接映射 |
| 群聊（Room） | 无 | 需要 N 个 Session 的汇聚视图 |
| roster / 在线状态 / 未读 | 无 | 需要引擎自己维护 |
| feed（团队增量） | `/event`（运行时增量） | 事件粒度、字段、重放语义都不同 |
| session-follow 帧 | `/session/{id}/message` + `/event` | UI 期望已装配的 turn 帧 |

因此引擎做三件事：

1. **身份层**：把 Bot / Room 持久化为团队记录，并维护 `botId ↔ sessionID` 索引。
2. **协议层**：`api/bot` endpoint → opencode HTTP 调用；opencode 事件 → feed / follow 帧。
3. **投影层**：把 opencode 的 message/part 投影成 DS Bot UI 认识的 turn / tool / stream 结构。

## 5. 组件职责

### 5.1 `apps/shell`

- 一个**自建的最小 Rune 应用**（不是 fork `apps/desktop`）：窗口、菜单、托盘、
  快捷键、单实例、更新器，加一个全窗口的 `browser-pane` 表面。
- 只依赖 `rune` + `browser-pane` + 少量 `opencode-*` 基础 crate。

为什么不是 fork `apps/desktop`：已核对源码，`apps/desktop` 的浏览器能力挂在
`BrowserPane` / `SessionPane` / `panels` 之上（`open_new_browser_tab_for_session`、
`panel_surfaces`、会话级快捷键），而 `ui.browserSurface` 只是插件宿主的一个原生节点
（`plugin_host/native/browser.rs:586`）。裁剪它比直接组合 `browser-pane` 更贵。

已确认可用的公开 API（`crates/browser-pane`）：

```rust
let mut host = browser_pane::BrowserHost::new();
host.set_waker(waker);
host.set_keep_engine(true);
let tab = host.open_tab(&url);            // -> u64
host.status();                            // EngineStatus（下载/校验/就绪/失败）
host.tab(tab);                            // -> Option<&BrowserTab>
host.surface_el("openbot", tab, scale, zoom, access, pressed); // -> El
```

注意：`surface_el` 是 `impl BrowserHost` 上的公开方法，但它要求调用方提供
`fn(&mut S) -> &mut BrowserHost` 的访问器与 `fn(&mut S, u64)` 的点击回调，
所以壳的 `App` 必须直接持有 `BrowserHost`（或一个可投影到它的字段）。

`TODO(P1)`：确认 `browser-pane` 的 `engine` feature 在最小应用里如何启用下载/校验
（`EngineStatus` 已公开；安装入口在 `installer` 模块，需在壳里接一个重试按钮）。

### 5.2 `crates/openbot-surface`

```rust
// 目标形态（未实现）
use browser_pane::BrowserHost;

pub struct Surface {
    pub host: BrowserHost,
    pub tab: u64,
}

pub fn open(port: u16, token: &str) -> Surface {
    let mut host = BrowserHost::new();
    host.set_keep_engine(true);
    let tab = host.open_tab(&openbot_surface_url(port, token));
    Surface { host, tab }
}

pub fn view(app: &mut App, scale: f32) -> rune::El {
    app.surface.host.surface_el(
        "openbot",
        app.surface.tab,
        scale,
        1.0,
        |app: &mut App| &mut app.surface.host,
        App::focus_page,
    )
}
```

要点：

- 复用 `browser-pane` 的 `BrowserHost`、`surface_el`、`NativeSurface`，不自己接 CEF。
- `BrowserHost` 负责引擎发现、下载、校验、帧传输、输入转发与站点权限。
- 页面不允许导航到外部源：`browser_policy::allowed_destination` 白名单只放
  `127.0.0.1:<engine>`；外链交给系统浏览器。
- 禁用下载、打印、右键菜单中的开发者项（保留「重新加载」用于排障）。
- 缩放：跟随系统 DPI；页面本身由 `viewport` 自适应。

### 5.3 `apps/engine`

模块划分：

```
src/
  index.mjs            启动、握手、信号处理
  config.mjs           env 解析与默认值
  http/server.mjs      路由、cookie、SSE 生命周期
  http/envelope.mjs    ok()/fail() 与错误码
  routes/bot.mjs       POST /api/bot 分发
  routes/feed.mjs      GET /api/bot/feed
  routes/session.mjs   GET /api/bot/session
  routes/static.mjs    ui/dist 与 SPA fallback
  opencode/client.mjs  HTTP 客户端（session/message/part/permission/form/event）
  opencode/events.mjs  /event 订阅、重连、事件归一化
  domain/team.mjs      Bot / Room / prefs 持久化
  domain/sessions.mjs  botId ↔ sessionId、turn 投影
  domain/project.mjs   message/part → DS Bot 事件
  domain/feed.mjs      seq 环、重放、boot id
  domain/attachments.mjs 图片/文件暂存
```

约束：

- 无框架、无 ORM。持久化用 `bun:sqlite` 或单个 JSON + 原子写（`rename`）。
- 所有 opencode 调用集中在 `opencode/client.mjs`，便于以后换版本。
- 所有 DTO 形状在 `domain/` 中定义，路由层只做参数校验。

### 5.4 `ui/`

不是重写 UI，而是「构建壳」：

- `vite.config.mjs`：以 `third_party/DS-Bot/app/ui` 为 root，复用上游 `vite.config.js` 的
  alias / CSS 提取逻辑；输出到 `ui/dist`。
- `src/bridge.js`：`window.dsBotApp` 垫片（见 `docs/ui-contract.md`）。
- `src/brand.css`：产品名、图标、标题栏配色覆盖。
- `index.html`：沿用上游 CSP，只改 title 与图标。

`TODO`：上游 `app/vite.config.js` 约 11 KB 且含构建期 CSS 提取，优先「复制 + 改 outDir」
而非重写；每次升级 DS-Bot 时对比该文件。

## 6. 数据所有权

| 数据 | 位置 | 所有者 |
| --- | --- | --- |
| Bot 定义、Room、prefs | `<data>/team.json` （或 `team.db`） | engine |
| botId ↔ sessionId 索引 | 同上 | engine |
| 附件暂存 | `<data>/staging/`（30 分钟 TTL） | engine |
| Session / Message / Part | opencode 的数据目录 | opencode |
| Provider key / 登录态 | opencode auth | opencode |
| UI 偏好（主题、字号） | engine 的 prefs + localStorage | 两者 |

原则：**opencode 是会话内容的唯一事实源**；engine 只存身份与索引，绝不复制消息正文。
这样 `opencode` 升级、导入导出、CLI 直连都不会产生分叉。

## 7. 关键契约

### 7.1 `POST /api/bot`

请求：

```json
{ "endpoint": "send", "payload": { "sessionId": "ses_...", "text": "hi" } }
```

响应（成功）：

```json
{ "ok": true, "value": { } }
```

响应（失败）：

```json
{ "ok": false, "error": { "code": "bot/invalid", "message": "…", "details": {} } }
```

错误码沿用 DS Bot：`bot/invalid`、`bot/not-found`、`bot/refused`、`bot/read-only`、
`bot/unavailable`、`bot/internal`。HTTP 状态恒为 200（SSE 与鉴权失败除外）。

### 7.2 `GET /api/bot/feed`

```
event: hello
data: {"boot":"<uuid>","feedSeq":42,"revision":7}

event: revision        # 团队被保存，重新拉 state
data: {"revision":8}

event: live            # 工作变化但没有新 revision，重新拉 state
data: {"key":"..."}

event: message         # 某个 Bot 自己的 chat 多了一条
data: {"sessionId":"...","item":{...}}

event: stream          # 正在写的回复
data: {"sessionId":"...","kind":"start|delta|end","...":...}

event: notice
data: {"kind":"...","roomId":"..."}

event: room
data: {"roomId":"..."}
```

- 每条消息带 `id: <boot>:<seq>`；客户端重连时带 `Last-Event-ID` 或 `?after=&boot=`。
- 环大小 512，超出后客户端会收到全量重同步（`resumed:false`）。
- 引擎从 opencode `/event` 派生这些事件；映射见 `docs/api-mapping.md`。

### 7.3 `GET /api/bot/session?id=<sessionId>&after=<seq>`

```
event: frame
data: {"type":"opening","cursor":{"seq":100},"events":[...]}

event: frame
data: {"type":"event","event":{"type":"user/message",...}}

event: frame
data: {"type":"assistant-stream","turn":3,"text":"…"}

event: error
data: {"code":"bot/not-found","message":"…"}

event: end
data: {}
```

- 先发 opening（含快照与游标），再按 seq 顺序补发 durable 事件，最后进入 live。
- `assistant-stream` 只描述正在生成的回复；结束后由 `assistant/message` 事件落盘。
- 客户端传 `after` 时，引擎从环或 opencode 消息页补齐缺口；补不齐则重新 opening。

## 8. 状态与重连

### 8.1 引擎内部状态机（feed）

```
Disconnected ──connect──► Subscribing ──hello──► Live
     ▲                        │                  │
     └──────backoff───────────┘◄────error────────┘
```

- 订阅 opencode `/event`；断线后指数退避重连（0.5s/1s/2s/5s）。
- 重连成功后先补 `/event` 无法重放的部分：拉一遍 `state` 的 revision，必要时推 `revision`。
- feed 的 seq 只增不减；`boot` 在引擎进程启动时生成。

### 8.2 UI 侧

DS Bot UI 已实现重连、`lost`、SSE 生命周期；引擎不需要额外协议，只要保证：

- `hello` 在每次连接开始时发送，且 `resumed` 字段正确。
- 终止性错误码只用于真正终止的场景（`bot/not-found` 等）。
- 不让单条 SSE 连接活过 10 分钟（主动 `rotate` 注释 + 客户端立即重连）。

## 9. 安全

- 仅 loopback；不提供远程访问、不监听局域网。
- 一次性 token 换 cookie；cookie `HttpOnly`、`SameSite=Strict`、`Path=/`。
- 保留 DS Bot 的 CSP；`connect-src 'self'` 保证 UI 不能外联。
- 引擎拒绝 `Origin` 不是自身源的写请求（防 DNS rebinding）。
- 附件只接受白名单 MIME，大小上限沿用 DS Bot（单文件 16 MB / 总量 64 MB）。
- 不实现 DS Bot 的 mobile / phone / IM / 远程 API；这些 endpoint 返回 `bot/refused`。

## 10. 打包

Windows 目标：

```
OpenBot/
  openbot.exe                 Rune 薄二进制
  openbot-desktop.dll         Rune 应用库
  openbot-engine.exe          bun build --compile
  resources/ui/               ui/dist
  resources/browser-engine/   首次启动按需下载（Rune 既有）
```

- UI 产物在构建期生成，运行期只读。
- 引擎二进制在构建期用 Bun 编译；开发期直接 `bun run`。
- 更新器只替换 `openbot-desktop.dll`、`openbot-engine.exe`、`resources/ui`。

## 11. 不做什么

- 不实现 DSH（DeepSeek Harness）兼容层，不加载 `@deepseek-ai/dsh` 的宿主服务。
- 不保留 DS Bot 的 Electron 主进程、`app/engine`、`start.ps1`。
- 不实现手机端、IM 桥接、电话配对、远程访问。
- 不实现 DS Bot 的 computer-use、浏览器自动化面板、连接器、密钥保险库、日程、
  记忆、学习卡（除非后续明确要求）。
- 不承诺第三方 DS Bot 插件兼容。

## 12. 风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| DS Bot UI 与 DSH 客户端包强耦合 | 构建失败或运行时缺 API | 先做 `ui/` 构建冒烟；锁定 `@deepseek-ai/*` 版本 |
| `api/bot` DTO 形状复杂 | 兼容层工作量被低估 | 以「UI 实际调用点」为准，逐屏点亮，不做全量 |
| opencode 版本演进 | 接口漂移 | 客户端集中在一个模块；锁定版本并记录 |
| CEF 首次下载失败 | 首次启动不可用 | 复用 Rune 的下载/校验/重试与错误页 |
| 两个 sidecar 的退出竞态 | 僵尸进程 | 壳负责 kill 进程组；引擎监听 stdin EOF 自杀 |

## 13. 验收（架构层）

1. `cargo run -p openbot-shell` 启动后能看到引擎的占位页。
2. 引擎单独运行时，`POST /api/bot {"endpoint":"state"}` 返回 `bot/not-implemented`，
   而不是崩溃。
3. `GET /api/bot/feed` 持续 60 秒不掉线，且 `hello` 可被 `curl -N` 看到。
4. UI 构建产物能在普通 Chrome 中打开并进入 DS Bot 的加载态。
