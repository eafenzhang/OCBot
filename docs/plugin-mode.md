# 插件模式

> 结论：**能，而且不用改 Rust。** 但它是一种「寄生在 Rune 里的伴随形态」，
> 不是独立产品的替代品。建议作为 P1 的验证载体与可选分发形态，独立壳仍是正式产品。

## 1. 三种「插件」先分清

| 说法 | 实际含义 | 可行性 |
| --- | --- | --- |
| Rune 插件（Psychoscript JS） | 装进 OpenCode (Rune)，贡献窗口/面板/命令 | ✅ 推荐，本仓库已给骨架 |
| opencode 插件（server hooks） | 跑在 opencode 进程里的工具/钩子 | ❌ 承载不了 UI 与团队状态 |
| 可插拔架构 | 内核 + 扩展点 | ✅ 已经具备：engine/UI 与宿主解耦 |

下面只讨论第一种。

## 2. 能力依据（已核对 contract.json）

Rune 的插件契约已经提供了做这件事需要的全部积木：

| 能力 | 契约 | 用途 |
| --- | --- | --- |
| `ctx.AddWindow` | 1.14 | 一个可缩放、可设标题的辅助窗口 |
| `ctx.AddCommand` | 1.0 | 命令面板项 + 快捷键 |
| `Embeds.CreateAsync` / `ui.embed` | 1.14 | 插件私有的隔离 web surface，允许 loopback `http://127.0.0.1` |
| `Embeds.Navigate/Reload/EvalAsync` | 1.14 | 导航、刷新、注入脚本（本项目不需要注入） |
| `Process.Spawn` | 1.0 | 启动 `ocbot-engine`（以及可选的自有 `opencode serve`） |
| `Http.FetchAsync` | 1.0 | 健康检查 |
| `App.PluginDataDir()` | 1.15 | 引擎的数据目录 |
| `App.PluginOptions()` | 1.15 | 从 `opencode.json` 读引擎路径等配置 |
| 用户插件目录 | — | `<data>/plugins/<id>`，首次运行要求「信任」 |

安装位置（源码 `apps/desktop/src/plugin_host/runtime/sources.rs:158-165`）：

```
--plugin-dir <dir>            Dev
<config>/plugins-override     Override
<data>/plugins                User（已安装）
```

Windows 上 `<data>` 由 `rune-opencode` 这个 app id 决定；`scripts/install-plugin.ps1`
会探测 `%APPDATA%` / `%LOCALAPPDATA%` 下的候选目录。

## 3. 两种宿主形态

### 3.1 侧栏面板（当前 `plugins/ocbot` 用这个）

> 辅助窗口版本已试过，但 `AddWindow` 的首帧 `props.width/height` 为 `0x0`，
> `ui.embed` 因此只剩十几像素宽。面板的 `PanelProps` 会给出真实的窗格宽高，
> 是当前可靠的宿主；窗口等尺寸问题解决后再切回。

打开面板时，插件把当前 Rune 会话的目录（`Sessions.Routed().directory`）发给引擎的
`POST /internal/workspace`；引擎用 `POST /api/session/{id}/move` 把 Bot 的会话移到该项目，
并记进 `team.json`。否则 Bot 会落在引擎的安装目录里干活。

### 3.2 辅助窗口（已实现过，暂不启用）

```
Rune 主窗口
  └─ 命令 "OC Bot" (mod+shift+o)
       └─ AddWindow("main")  ──►  ui.embed(engine URL)
                                      │
                          ocbot-engine ──► opencode serve
```

- 一个 1280×840 的可缩放窗口，标题 "OC Bot"。
- UI 跑在 `Embeds` 的隔离上下文里，自带 `/bridge.js`，无需 `EvalAsync`。
- 引擎由 App 半边 `Process.Spawn` 启动，随 Rune 退出而结束。

### 3.3 会话侧栏面板（旧描述）

`ctx.AddPanel` + `ui.embed`（或 `Browser.OpenAsync` + `ui.browserSurface`）。

- 优点：跟会话绑定，适合「在某个项目里边聊边看」。
- 缺点：宽度只有侧栏那么宽，DS Bot 的三栏布局会被压扁；需要先有一个会话。
- 适合做「OC Bot 侧聊」这种补充，不适合做主界面。

### 3.3 不作为 opencode 插件

opencode 的插件是服务端钩子（工具前后、事件），没有 UI 宿主，也不该承担团队状态。
把 engine 塞进 opencode 进程只会让升级和排障更难。

## 4. 关键约束（决定它是不是产品）

| 约束 | 影响 | 缓解 |
| --- | --- | --- |
| 窗口是**辅助窗口** | 不是应用主窗口；任务栏/托盘/图标仍是 Rune | 接受「伴随形态」定位 |
| 依赖用户已装 Rune ≥ 1.14 | 无法覆盖只用 opencode CLI 的用户 | 独立壳仍要保留 |
| `Embeds` 是隔离上下文 | 无宿主 cookie / 下载 / 拖拽 / 通知 | `bridge.js` 降级；拖拽与通知在插件形态关闭 |
| 拿不到宿主服务器凭据 | `Servers.Endpoint()` 明确不暴露凭证 | 引擎自己 `spawn` 一个 `opencode serve --port 0`，从 stdout 读地址和密码，随引擎退出 |
| 插件只能是文本 | 不能打包 90 MB 的引擎二进制 | 引擎单独安装；插件只放 JS |
| 首次运行要「信任」 | 多一步用户操作 | 文档说明；正式分发可考虑内置到自建 Rune |
| 没有独立更新器 | 升级要换插件目录 + 引擎 | 独立壳负责正式更新 |

## 5. 与独立壳的对比

| 维度 | 独立壳（`apps/shell`） | Rune 插件（`plugins/ocbot`） |
| --- | --- | --- |
| 开发成本 | 需要 Rust + Rune 组合 | 纯 JS，1–2 天可跑通 |
| 产品品牌 | 完全自有 | 依附 Rune |
| 安装 | 一个安装包 | Rune + 插件目录 + 引擎，三件事 |
| 窗口 | 主窗口 | 辅助窗口 |
| 原生能力 | 托盘、通知、拖拽、更新器 | 受插件契约限制 |
| 适合 | 正式产品 | 验证、内部试用、伴随工具 |

## 6. 建议路线

**双宿主，同一套 engine + UI。**

1. **P0.5（1–2 周）**：用 `plugins/ocbot` 跑通真实 DS Bot UI。目的不是交付，而是
   在没有 Rust 的情况下验证投影层、`state`、feed、session follow——这是全项目风险最高的部分。
2. **P1**：同一套引擎接独立壳（`apps/shell`），替换掉插件里的临时窗口。
3. **可选**：把插件作为「已安装 Rune 用户」的轻量入口继续维护；两者的差异只在宿主，
   协议层完全一致。

这样做的额外好处：引擎/UI 被迫保持宿主无关，不会偷偷依赖 Rune 的某个私有能力。

## 7. 落地清单

- [x] `plugins/ocbot/{plugin.toml,app.js,init.js}`
- [x] `scripts/install-plugin.ps1`
- [ ] 确认 `App.PluginOptions()` 在目标 Rune 版本可用（1.15）
- [ ] 确认 `Embeds` 在该平台可用（`Embeds.Available()`）
- [ ] 引擎与 UI 的产物路径写进 `opencode.json`
- [ ] 插件形态下关闭：文件拖出、系统通知、下载、外部应用打开
- [ ] 记录一次完整启动耗时（Rune → 窗口可输入）

## 8. 验收

1. 安装插件后重启 Rune，命令面板出现 `OC Bot`。
2. `mod+shift+o` 打开窗口，看到 DS Bot 的团队界面。
3. 发一条消息，看到流式回复（需要引擎的 P1 handler 已实现）。
4. 关闭窗口再打开，会话仍在（embed 的 cookie 与引擎状态都保留）。
5. 退出 Rune，`ocbot-engine` 进程随之消失。