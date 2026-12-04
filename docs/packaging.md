# 打包

OC Bot 有两条分发线，共用同一套引擎与 UI：

| 形态 | 入口 | 端口 | 数据目录 |
| --- | --- | --- | --- |
| 程序 | `OCBot.exe` → `ocbot-engine.exe` → Edge app 窗口 | 47832 | `%APPDATA%\OCBot` |
| Rune 插件 | `plugins/ocbot` → `ocbot-engine` | 47831 | `%APPDATA%\rune-opencode\plugin-data\ocbot` |

两者端口与数据分开，可以同时运行。

## 构建

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package.ps1
```

产物：

```
dist/OCBot/
  OCBot.exe                启动器（约 1.2 MB）
  ocbot-engine.exe         Bun 单文件引擎
  resources/ui/            DS Bot UI 构建
  resources/opencode/      opencode CLI（能找到时随包）
dist/OCBot-win-x64.zip
```

## 启动器行为

1. 若 `127.0.0.1:47832` 已在监听，直接打开窗口；
2. 否则以 `DETACHED_PROCESS` 启动 `ocbot-engine.exe`，传入数据/UI 目录；
3. 轮询端口，就绪后启动 Edge：

   ```
   msedge --app=http://127.0.0.1:47832/ --window-size=1280,840
   ```

4. 启动器退出；引擎继续运行。

引擎在 `OCBOT_IDLE_EXIT_SECONDS`（启动器设为 900 秒）内没有请求、也没有打开的 SSE
连接时自行退出，所以关掉窗口不会留下永久后台进程。

## 安装包（待接）

`packaging/ocbot.iss` 是 Inno Setup 脚本草稿，安装到
`%LOCALAPPDATA%\Programs\OCBot`，带开始菜单与卸载项。需要本机安装 Inno Setup 后：

```powershell
iscc packaging\ocbot.iss
```

## 体积

- 引擎（Bun 单文件）约 60–90 MB；
- opencode CLI 约 290 MB，是 zip 的主要部分；
- 若目标机器已装 Rune/opencode，可以不分发 CLI，改为查找 PATH。

## 已知事项

- Edge 是 Windows 自带的；没有做 Chromium 自带。
- 程序没有托盘图标，窗口关闭后引擎按空闲退出。
- 自动更新尚未实现（先手动替换 `OCBot.exe` / `ocbot-engine.exe`）。