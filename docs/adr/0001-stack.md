# ADR-0001：Rune 原生壳 + opencode 服务 + DS Bot 前端

- 状态：已接受
- 日期：2026-12-03

## 背景

需要把 DS Bot 的界面能力与 opencode 的 agent 运行时结合，产出名为 Open Bot 的桌面产品。

## 候选

1. **Electron + DSH 替换为 opencode**：复用 DS Bot 的 `app/` 主进程，只换后端。
2. **纯 Web**：浏览器打开本地服务，不做桌面壳。
3. **Rune 原生壳 + opencode + DS Bot UI**：Rust 壳承载 CEF 网页表面。

## 决定

选择 3。

## 理由

- DS Bot 的 Electron 主进程与 DSH 深度绑定（`app/engine`、`session-pool`、`dsh-adapter`），
  候选 1 等于重写主进程，收益低于直接复用 Rune 已成熟的窗口/更新/服务托管能力。
- 候选 2 缺少托盘、全局快捷键、原生通知、单实例、自动更新与文件拖拽。
- Rune 已经内置 `browser-pane`（CEF sidecar）、`opencode-servers`（服务发现/重连状态机）、
  `opencode-kit`（HTTP/SSE 客户端），三者正好覆盖本项目需要的全部底层能力。
- UI 只需三个同源接口，把它放进 CEF 与放进 Electron 的成本相同，但壳侧成本大幅下降。

## 代价

- 需要维护一层 `api/bot` 兼容引擎（Node/Bun sidecar）。
- 打包体积增加一个 Bun 运行时（约 60–90 MB）。
- CEF 引擎按需下载（Rune 既有行为），首次启动需要网络。

## 后果

- Rust 侧不实现团队业务。
- DS Bot 的 Electron 主进程整体弃用，只保留 `app/ui` 与 `ds-bot/src/client`。
