# apps/shell

Rune 原生壳。骨架阶段只有 `src/main.rs`。

## 目标形态

```
apps/shell/src/
  main.rs            入口（薄）
  window.rs          窗口状态、单实例
  menu.rs            原生菜单与快捷键
  tray.rs            托盘与角标
  updater.rs         更新器接线
  engine.rs          openbot-engine 的启动/监督/退出
  surface.rs         browser-pane tab 的创建与策略
```

## 与 opencode-rune 的关系

**不 fork `apps/desktop`。** 已核对源码：它的浏览器能力挂在会话与面板系统上
（`BrowserPane` / `SessionPane` / `panels`），而 `ui.browserSurface` 只是插件宿主节点。

改为直接组合 `rune` + `browser-pane`：

- `BrowserHost::new()` / `open_tab(url)` / `status()` / `tab(id)`
- `BrowserHost::surface_el(key, tab, scale, zoom, access, pressed)` → 全窗口

可复用的 Rune 基础：窗口、菜单、托盘、快捷键、更新、崩溃上报。