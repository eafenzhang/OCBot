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

## 签名（可选，推荐）

清单可以带 Ed25519 签名，防止有人同时替换包和哈希：

```powershell
# 只生成一次
node scripts\sign-manifest.mjs --generate keys

# 发版时签名
powershell -File scripts\release.ps1 -BaseUrl https://example.com/ocbot -SignKey keys\update-key.pem
```

签名覆盖 `{ version, url, sha256 }`（固定顺序）。校验方需要公钥，二选一：

- `%APPDATA%\OCBot\settings.json` 的 `updatePublicKey`
- 环境变量 `OCBOT_UPDATE_PUBKEY`

值就是 `keys\update-key.pub` 的内容（base64 SPKI）。

引擎校验规则：清单有 `signature` 且配置了公钥时必须验签通过；验签失败会返回
`{ available: false, reason: "signature invalid" }`，不会提示更新。

## 界面入口

设置 → 关于 OC Bot 顶部有「OC Bot 更新 / 检查更新」：调用引擎的 `update-check`，
显示当前版本、是否有新版、以及下载链接。没有配置更新地址时显示「未配置更新地址」。

DS Bot 自带的更新区块会被隐藏——它绑定的是这套构建里不存在的宿主，只会显示
「已关闭更新检查」，与本产品矛盾。

启动器的自动检查（见上）与这个按钮互不依赖：按钮给用户主动确认，启动器负责后台下载。
## 默认在线更新（GitHub Releases）

- 默认清单地址已内置：`https://github.com/eafenzhang/OCBot/releases/latest/download/manifest.json`
- 启动器和引擎在未配置 `OCBOT_UPDATE_URL` / `settings.json` 时会自动使用该地址；仍可通过环境变量或关于页的更新源覆盖。
- 发版：先 `scripts\package-three.ps1` 生成 3 个产物，再运行 `scripts\publish-github-release.ps1`，脚本会生成 slim payload 更新 zip + manifest.json，并用 `gh release create/upload` 发布到 GitHub Releases。
- 更新 zip 只包含启动器/引擎/UI（不含 `resources\opencode`），`apply-update.ps1` 合并覆盖安装目录，因此完整版与独立版安装都能安全更新。
- 升级版本时同步修改 `Cargo.toml` 与 `packaging/ocbot.iss` 的版本号，再发布新 tag。
