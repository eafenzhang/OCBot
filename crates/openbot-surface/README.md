# crates/openbot-surface

对 `browser-pane` 的薄封装：一个全窗口 CEF 表面，加载引擎托管的 UI。

## 策略

- 只允许 `http://127.0.0.1:<engine>/`；其他 URL 交给系统浏览器。
- 禁止下载、打印、开发者工具（保留「重新加载」）。
- 不使用多 tab：产品只有一个页面。
- 首次导航带一次性 token，引擎换 cookie 后 302 到 `/`。

## 依赖

`browser-pane` 来自 opencode-rune 的 workspace（git 依赖，rev 与 Rune 对齐）。
骨架阶段先不引入，保持 `cargo build` 可离线通过。