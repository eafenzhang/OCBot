# plugins/openbot

Rune（Psychoscript JS）插件形态的 Open Bot。它不写 Rust，直接装进 OpenCode (Rune)。

## 组成

| 半边 | 文件 | 职责 |
| --- | --- | --- |
| App | `app.js` | 启动并看护 `openbot-engine`（Process 服务），每进程一次 |
| Window | `init.js` | 一个辅助窗口 + 一个隔离 web surface（`Embeds`），加载引擎托管的 UI |

命令：`Open Bot`（`mod+shift+o`）打开窗口。

## 需要的配置

插件没有自己的设置页，选项放在 `opencode.json` 的插件条目里：

```json
{
  "plugin": {
    "openbot": {
      "enginePath": "C:/Program Files/OpenBot/openbot-engine.exe",
      "uiDir": "C:/Program Files/OpenBot/resources/ui",
      "port": 47831,
      "token": "change-me",
      "opencodeUrl": "http://127.0.0.1:4096",
      "opencodeAuth": "Bearer ..."
    }
  }
}
```

开发期可以直接跑源码：

```json
{
  "plugin": {
    "openbot": {
      "engineEntry": "D:/opencode/apps/engine/src/index.mjs",
      "runtime": "bun",
      "uiDir": "D:/opencode/ui/dist"
    }
  }
}
```

## 安装

见 `scripts/install-plugin.ps1`。它把本目录复制到 Rune 的 `<data>/plugins/openbot`，
下次启动时插件会要求一次「信任」。

## 已知限制

- 窗口是 **辅助窗口**（`AddWindow`），不是应用主窗口；关闭 Rune 会一并关闭。
- `Embeds` 是隔离上下文：没有宿主 cookie、下载、拖拽、系统通知。DS Bot UI 的这些入口
  会走 `bridge.js` 的降级分支（隐藏或空实现）。
- 引擎需要单独安装（插件文件只能是文本，不能打包 90 MB 的二进制）。
- 需要 contract ≥ 1.14 且有 embed 引擎的构建。

完整的可行性分析见 `docs/plugin-mode.md`。