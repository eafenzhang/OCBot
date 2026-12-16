# OC Bot

[GitHub 仓库](https://github.com/eafenzhang/OCBot) · [发布与更新](https://github.com/eafenzhang/OCBot/releases)

OC Bot 是一个桌面端 AI 团队工作台：**Rune 原生壳 + opencode 服务 + DS Bot 前端**。

当前已实现 DS Bot 0.4.12 界面 + opencode 兼容引擎，提供 Rune 插件与独立 Windows 程序（含单文件 exe、运行时自动识别与在线安装）。

## 组合方式

| 层 | 来源 | 职责 |
| --- | --- | --- |
| 原生壳 | [opencode-rune](https://github.com/anomalyco/opencode-rune) | 窗口、菜单、托盘、更新、CEF 网页表面、opencode 服务进程管理 |
| 网页表面 | `browser-pane`（Rune 内置 CEF sidecar） | 全窗口承载 React UI，指向本机 loopback |
| 兼容引擎 | 本仓库 `apps/engine` | 把 opencode 能力翻译成 DS Bot 的 `api/bot` 契约，托管团队状态 |
| 推理后端 | [opencode](https://github.com/anomalyco/opencode) `serve` | Session / Message / Part / 工具调用 / 权限 / 事件流 |
| 前端 | [DS-Bot](https://github.com/Fei-Craft/DS-Bot) `app/ui` + `ds-bot/src/client` | 团队侧栏、会话、Bot 设置、群聊等全部界面 |

```
┌──────────────────────────── OC Bot (Rune, Rust) ────────────────────────────┐
│  shell: window / tray / menus / updater / dialogs                             │
│                                                                               │
│  ┌───────────── browser-pane (CEF sidecar) ─────────────┐                      │
│  │  http://127.0.0.1:<engine>/  →  DS Bot React UI      │                      │
│  └───────────────────────┬──────────────────────────────┘                      │
│                          │ POST /api/bot, SSE /api/bot/feed, /api/bot/session  │
│  ┌───────────────────────▼──────────────┐        ┌──────────────────────────┐  │
│  │ ocbot-engine (Bun sidecar)         │  HTTP  │ opencode serve           │  │
│  │  · api/bot 兼容层                    ├───────►│  · session/message/part  │  │
│  │  · team store (bots / rooms)         │  SSE   │  · permission / form     │  │
│  │  · feed & session-follow 帧          │◄───────┤  · /event 事件流         │  │
│  └──────────────────────────────────────┘        └──────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────────┘
```

## 目录

```
apps/shell/        Rune 桌面壳（薄二进制，后续接入 opencode-rune 的 apps/desktop）
apps/engine/       ocbot-engine：api/bot 兼容层 + 团队状态 + SSE
crates/            Rust 侧胶水：引擎进程托管、CEF 表面
ui/                DS Bot 前端的构建壳（Vite 配置、桥接垫片、品牌层）
plugins/ocbot/   Rune 插件形态：辅助窗口 + 隔离 web surface，不写 Rust
docs/              架构、接口映射、UI 契约、插件模式、路线图、ADR
patches/           对第三方源码的补丁策略（默认不打补丁）
scripts/           拉取源码、构建、开发脚本
third_party/       上游源码（不提交，见 .gitignore）
```

## 快速开始（骨架阶段）

```powershell
pwsh scripts/fetch-third-party.ps1   # 拉取 DS-Bot 与 opencode-rune 源码到 third_party/
pwsh scripts/bootstrap.ps1           # 检查工具链并安装依赖
pwsh scripts/dev.ps1                 # 启动引擎（UI 构建产物存在时一并托管）
pwsh scripts/install-plugin.ps1      # 可选：装进已安装的 OpenCode (Rune)
powershell -ExecutionPolicy Bypass -File scripts\package.ps1             # 完整版（内含 opencode CLI）
powershell -ExecutionPolicy Bypass -File scripts\package.ps1 -Slim       # 独立版（自动识别/在线安装运行时）
powershell -ExecutionPolicy Bypass -File scripts\package.ps1 -Embedded   # 单文件 exe（引擎+UI 内嵌）
powershell -ExecutionPolicy Bypass -File scripts\smoke.ps1              # 打包后冒烟检查
cargo build -p ocbot-engine-host -p ocbot-surface -p ocbot-shell
```

## 文档

- [架构](docs/architecture.md)
- [api/bot ↔ opencode 映射](docs/api-mapping.md)
- [UI 契约与桥接垫片](docs/ui-contract.md)
- [插件模式](docs/plugin-mode.md)
- [打包与分发](docs/packaging.md)
- [更新](docs/updates.md)
- [现状与已知问题](docs/status.md)
- [待办与可接入清单](docs/backlog.md)
- [路线图](docs/roadmap.md)
- [ADR-0001 技术栈](docs/adr/0001-stack.md)

## 状态

已交付能力、验收记录和剩余项见 [docs/status.md](docs/status.md) 与 [docs/gaps.md](docs/gaps.md)。
