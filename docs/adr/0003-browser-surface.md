# ADR-0003：UI 由引擎同源托管，CEF 直接加载

- 状态：已接受
- 日期：2026-12-03

## 背景

DS Bot UI 使用相对路径 `fetch('api/bot')`、`fetch('api/bot/feed')`、`fetch('api/bot/session')`，
并通过 `credentials: 'same-origin'` 发送 cookie。任何跨源代理都会破坏 cookie 与相对路径。

## 决定

`openbot-engine` 同时托管 `ui/dist` 静态文件与 `/api/bot*`，两者同源同端口。
CEF 的起始 URL 为 `http://127.0.0.1:<port>/`。

## 理由

- 与 DS Bot 现有 `app/engine/index.js` 的做法一致：一个进程服务 UI 与 API。
- 不需要在 Rune 侧写反向代理，也不需要给 UI 打补丁改 API 基址。
- CSP 可保持 DS Bot 原样：`connect-src 'self'`。

## 细节

- 引擎监听 `127.0.0.1`，端口由 OS 分配（`port: 0`）。
- 首次导航携带一次性 `?token=`，引擎校验后设置 `HttpOnly; SameSite=Strict` cookie，
  然后 302 到 `/`，把 token 从地址栏与历史中移除。
- 静态资源不校验 token；`/api/bot*` 与 `/healthz` 之外的内部路由校验。

## 后果

- 不允许把 UI 部署到独立域名或 CDN。
- 未来若要支持远程访问，需要单独设计鉴权，不在本 ADR 范围内。
