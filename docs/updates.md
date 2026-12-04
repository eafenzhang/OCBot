# 更新

程序是“一个安装目录 + 一个可执行文件”，所以更新就是替换目录内容。分两步：**检查/下载**（自动）
与**替换**（显式，脚本）。

## 清单（manifest）

```json
{
  "version": "0.1.1",
  "url": "https://example.com/ocbot/OCBot-0.1.1-win-x64.zip",
  "sha256": "b134…3e42",
  "notes": "",
  "builtAt": "2026-12-04T14:00:00.000Z"
}
```

`scripts/release.ps1` 生成这个文件：

```powershell
powershell -File scripts\release.ps1 -BaseUrl https://example.com/ocbot
# dist\release\OCBot-0.1.1-win-x64.zip
# dist\release\manifest.json
```

`url` 支持绝对地址；版本号按点分段比较，`0.1.10 > 0.1.9`。

## 检查与下载（启动器）

启动器打开窗口后，从以下位置读清单地址：

1. 环境变量 `OCBOT_UPDATE_URL`
2. `%APPDATA%\OCBot\settings.json` 的 `updateUrl`

```json
{ "updateUrl": "https://example.com/ocbot/manifest.json" }
```

两者都没有就不检查。检查过程：

1. `curl` 取清单到 `%APPDATA%\OCBot\updates\manifest.json`
2. 与内置版本比较（`OCBot.exe --version`，同时写 `launcher.log`）
3. 有新版：下载到 `updates\OCBot-<ver>.zip`
4. `Get-FileHash` 校验 `sha256`，不一致就删除并记录
5. 校验通过记录 `update <ver> staged at …`

**不会自动替换**：替换运行中的 exe 需要退出进程，静默做会在下载损坏或半途时把安装弄坏。

## 替换（显式）

```powershell
powershell -File scripts\apply-update.ps1 `
  -Zip "$env:APPDATA\OCBot\updates\OCBot-0.1.1.zip" `
  -WaitForExit -Relaunch
```

- 等 `OCBot.exe` 退出（或先关窗口），停掉该目录下的 `ocbot-engine.exe`
- 解压到临时目录，**合并**覆盖安装目录（不会删掉完整版带的 `resources\opencode`）
- 可选重新启动

## 版本号

工作区版本在 `Cargo.toml` 的 `[workspace.package] version`，启动器用它做比较，
安装包文件名也用同一版本。发版前改这里再跑 `package.ps1` / `release.ps1`。

## 安全与限制

- 只校验清单里的 sha256；清单本身应放在 HTTPS 上，否则中间人可以同时改包和哈希
- 没有增量更新：每次是整包（完整版 183 MB / 精简版 39 MB）
- 没有签名：后续可以给清单加 Ed25519 签名，启动器内置公钥
- 不检查“更新后是否还能启动”；失败时用户可以重新运行安装包覆盖安装