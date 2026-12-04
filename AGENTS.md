# Open Bot 仓库规则

## 这个项目是什么

Open Bot = Rune 原生壳 + opencode `serve` + DS Bot 前端 + 一层把 opencode 翻译成
DS Bot `api/bot` 契约的兼容引擎。三层缺一不可：

1. **壳**负责操作系统集成，不实现团队业务。
2. **引擎**负责团队语义与协议转换，不实现 UI。
3. **UI** 只允许调用 `POST api/bot`、`GET api/bot/feed`、`GET api/bot/session` 三个同源接口。

## 硬规则

1. **不修改 `third_party/`。** 上游源码只读；需要改动时走 `patches/` 并在构建时应用，
   或在本地覆盖层实现。禁止直接编辑 vendored 目录。
2. **前端不新增宿主接口。** DS Bot UI 已固定为三接口。新增能力先加到 `api/bot` 的
   endpoint，再改 UI；不要在 UI 里直接 `fetch` opencode。
3. **引擎不写 UI 逻辑。** 引擎只做 DTO 转换、状态归属、SSE 帧生成。
4. **Rust 不复制 JS 业务。** 团队/会话语义留在 TypeScript/JavaScript 侧。
5. **loopback only。** 所有监听地址必须是 `127.0.0.1`，禁止 `0.0.0.0`。
6. **没有密钥进入仓库。** provider key 由 opencode 自己保存；`team.json` 只存 id 与偏好。

## 分层与依赖方向

```
apps/shell  ──►  crates/openbot-surface ──►  browser-pane (Rune)
     │
     └────────►  crates/openbot-engine-host ──►  apps/engine (进程边界)

plugins/openbot ──►  apps/engine (进程边界，同一条契约)
apps/engine     ──►  opencode HTTP/SSE
ui              ──►  api/bot (仅此)
```

禁止反向依赖：引擎不 import 壳，UI 不 import 引擎内部模块，crates 不 import `apps/`。

**两种宿主，一份协议。** `apps/shell` 与 `plugins/openbot` 都只能通过
`api/bot` 契约使用引擎；不允许插件形态给引擎加私有接口。

## 代码风格

- Rust：跟随 opencode-rune 的显式状态机约定（一个 `enum State` + `step`）。
- TypeScript/JavaScript：ESM、`node:` 内置模块优先、无框架、无 ORM。
- 日志：结构化单行 JSON 到 stderr；stdout 只用于握手。
- 注释只写「为什么」，不写「做了什么」。

## 验证

本仓库**不写单元测试**（沿用 opencode-rune 的约定）。验证方式：

- 引擎：`pwsh scripts/dev.ps1` 后手动打 `curl` 三个接口。
- UI：在 CEF 或 Chrome 中打开 `http://127.0.0.1:<port>/`。
- 壳：`cargo run -p openbot-shell`。

## 提交

英文、祈使句、一句话说明原因。小步提交。
