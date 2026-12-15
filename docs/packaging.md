# 打包

OC Bot 有两条分发线，共用同一套引擎与 UI：

| 形态 | 入口 | 端口 | 数据目录 |
| --- | --- | --- | --- |
| 程序 | `OCBot.exe` → `ocbot-engine.exe` → Edge app 窗口 | 17832 | `%APPDATA%\OCBot` |
| Rune 插件 | `plugins/ocbot` → `ocbot-engine` | 17831 | `%APPDATA%\rune-opencode\plugin-data\ocbot` |

两者端口与数据分开，可以同时运行。

## 体积构成

体积几乎全部来自两个 Bun 单文件，它们各自内含一份完整的 JavaScript 运行时：

| 部分 | 原始 | 压缩后 |
| --- | --- | --- |
| `resources/opencode/opencode-cli.exe` | 281 MB | 108 MB |
| `ocbot-engine.exe` | 93 MB | 22 MB |
| `resources/ui/` | 6.5 MB | 1.9 MB |
| `OCBot.exe`（启动器） | 1.2 MB | 0.3 MB |

`opencode` CLI 占安装包的约 75%。它是上游构件（Bun 单文件，含 TUI、全部 provider、内置资源），
不适合裁剪。所以提供两个构建：

| 构建 | 安装包 | 前提 |
| --- | --- | --- |
| 完整版 `OCBot-Setup-0.1.0.exe` | 143 MB | 无，开箱即用 |
| 独立版/精简版 `OCBot-Standalone-Setup-0.1.0.exe` | 30 MB | 自动识别本机运行时；未安装时在线下载安装 |
| 单文件独立 exe `OCBot-Standalone-0.1.0.exe` | 98 MB | 内嵌引擎与 UI；自动识别/在线安装运行时 |

独立版不带 CLI：启动器会先检查本机是否已有 opencode 运行时（Rune 安装、常见目录、PATH、`%APPDATA%\OCBot\runtime`）；
找不到时会显示安装进度页，自动从默认来源下载压缩包、解压到数据目录的 `runtime\opencode-cli.exe`、验证版本后启动。
下载地址可用 `OCBOT_RUNTIME_URL` 或 `settings.json` 的 `runtimeUrl` 覆盖，可用 `OCBOT_RUNTIME_SHA256`/`runtimeSha256` 校验。

引擎按以下顺序查找已有的：

1. `OCBOT_OPENCODE_BIN` 环境变量
2. 引擎同目录 / `resources/opencode/`
3. `%LOCALAPPDATA%\Programs\OpenCode Rune\opencode-cli.exe`
4. `%APPDATA%\rune-opencode\cli\<version>\opencode-cli.exe`（取最新版本）
5. `~/.opencode/bin/opencode`
6. `PATH` 上的 `opencode`

## 构建

```powershell
# 完整版：启动器 + 引擎 + UI + opencode CLI
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package.ps1

# 精简版：不带 CLI（运行时自动识别/在线安装）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package.ps1 -Slim

# 单文件独立 exe：内嵌引擎 + UI（同样自动识别/在线安装运行时）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package.ps1 -Embedded
```

产物：

```
dist/OCBot/                 完整版载荷
dist/OCBot-slim/            精简版载荷
  OCBot.exe                 启动器（约 1.2 MB）
  ocbot-engine.exe          Bun 单文件引擎
  resources/ui/             DS Bot UI 构建
  resources/opencode/       仅完整版有
dist/OCBot-win-x64.zip
dist/OCBot-slim-win-x64.zip
dist/OCBot-Standalone-0.1.0.exe   （-Embedded 单文件独立 exe）
```

`-SkipUi` 复用现有的 `ui/dist`，`-SkipEngine` 复用 `dist/ocbot-engine.exe`。

## 安装包

需要 Inno Setup 6（`winget install JRSoftware.InnoSetup`）。脚本按用户安装到
`%LOCALAPPDATA%\Programs\OCBot`，不需要管理员权限：

```powershell
$iscc = "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
& $iscc packaging\ocbot.iss             # 完整版 OCBot-Setup-0.1.0.exe
& $iscc /DSlim=1 packaging\ocbot.iss    # 独立版 OCBot-Standalone-Setup-0.1.0.exe
```

卸载时会按端口 17832 找到并结束引擎，插件形态的 17831 不受影响。

## 冒烟检查

构建后先跑一遍，确认打包出来的东西真的能起来：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\smoke.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\smoke.ps1 -Payload dist\OCBot-slim
```

它在 17833 端口用临时数据目录启动引擎，检查 `/healthz`、`state`、`chat`、一个已删除端点
返回 `bot/unsupported`、UI 首页与 `api/bot/feed`，最后杀掉进程并删除数据目录。

## 启动器行为

1. 若 `127.0.0.1:17832` 已在监听，直接打开窗口；
2. 否则以 `DETACHED_PROCESS` 启动 `ocbot-engine.exe`，传入数据/UI 目录；
3. 轮询端口，就绪后启动 Edge：

   ```
   msedge --app=http://127.0.0.1:17832/ --window-size=1280,840
   ```

4. 启动器退出；引擎继续运行。

引擎在 `OCBOT_IDLE_EXIT_SECONDS`（启动器设为 900 秒）内没有请求、也没有打开的 SSE
连接时自行退出，所以关掉窗口不会留下永久后台进程。

启动器日志：`%APPDATA%\OCBot\launcher.log`；引擎日志：`%TEMP%\ocbot-engine.log`。

## 图标与无控制台启动

- 应用图标：`packaging/ocbot.ico`；构建脚本用 `scripts/set-icon.ps1` 通过 Win32 资源 API 写入启动器/单文件 exe，安装包设置 `SetupIconFile` 与 `UninstallDisplayIcon`，网页带 favicon 供 Edge 窗口显示
- 启动时启动器调用 `curl.exe`/`powershell.exe`/`tar.exe` 全部带 `CREATE_NO_WINDOW`；引擎启动 opencode 与下载/解压运行时使用 `windowsHide: true`，不会弹出命令行窗口

## 已知事项

- Edge 是 Windows 自带的；没有做 Chromium 自带。
- 程序没有托盘图标，窗口关闭后引擎按空闲退出。
- 单文件 exe 首次运行会解压内嵌引擎/UI 到 `%APPDATA%\OCBot\app\<version>-<build-id>`，只解压一次；build-id 由构建生成，旧缓存不会被新 exe 复用。
- 启动器通过 `/healthz` 的 `build` 字段确认正在运行的引擎与当前构建一致才复用，否则选择新端口启动。
- 更新：启动器后台检查/下载/校验暂存，关于页可检查更新与配置更新源，`apply-update.ps1` 应用。
- 完整版与精简版可以装在同一台机器上，但共用端口 17832，不要同时启动。