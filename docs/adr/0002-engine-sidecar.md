# ADR-0002：api/bot 兼容层用 Bun sidecar，不用 Rust 重写

- 状态：已接受
- 日期：2026-12-03

## 背景

DS Bot 前端调用约 209 个 `api/bot` endpoint。它们背后的语义（roster、feed 重放环、
session follow 帧、请求去重、群聊委派、记忆）已经以纯 JS 实现，且与 UI 的字段形状强耦合。

## 决定

新增 `apps/engine`（Node 兼容的 ESM，运行时目标 Bun），实现 `api/bot` 契约；
Rust 只负责启动、握手、健康检查与退出。

## 理由

- 在 Rust 里重写这些语义会产生两份事实源，UI 字段一改就要同步改 Rust。
- DS Bot 的领域代码只在少数模块依赖 `@deepseek-ai/dsh-*`；绝大多数是纯函数/纯对象变换，
  可原样迁移。绑定 DSH 的适配层（`dsh-adapter`、`session-pool`、`models`）由我们替换为
  opencode 客户端。
- Bun 可 `--compile` 成单文件二进制，壳不需要用户安装 Node。

## 代价

- 多一个进程、多一次握手、多一份内存。
- 需要自己实现 `assembleAssistantStream` 等少量 DSH 客户端工具，或继续依赖其 npm 包。

## 后果

- `apps/engine` 是唯一实现 `api/bot` 的地方。
- `apps/shell` 不解析业务 DTO。
