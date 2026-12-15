# 对接差距（DS Bot 0.4.12，2026-12-15 核查并补齐）

> 契约端点来自 `third_party/DS-Bot/ds-bot/src/host/channel.js`，引擎处理器来自
> `apps/engine/src/routes/bot.mjs`，opencode 路由来自 CLI 的 `/openapi.json`。
> 运行 `node scripts/compare-contract.mjs --write` 可刷新文末计数。

## 契约总览

| 项 | 数量 |
| --- | --- |
| DS Bot 契约端点 | 201 |
| 引擎已对接（契约端点） | 61 |
| 已删除（返回 `bot/unsupported`） | 63 |
| 未对接（返回 `bot/not-implemented`） | 77 |
| 引擎自定义扩展端点 | 35+ |

## 本轮已补齐（2026-12-15）

### 原生界面与能力

- 原生右侧工作区 Files：`workspace-list` 分页/root、`workspace-read` offset/byteLimit、`workspace-search`、watch/unwatch
- 原生右侧工作区 Terminal：`terminal-open/list/input/resize/rename/clear/close/shells` + feed `terminal`/`terminal-exit`，xterm 直接显示
- 原生 Scheduled tasks：`schedules`/`schedule-create/delete/pause/enable/run` 映射 opencode automations（daily/weekly 转 cron）
- 设置→团队→定时任务页、Bot 设置定时任务卡片、输入框 `+` 定时任务入口全部恢复


### 修复保留界面里的死入口

- `set-prefs`：外观/通用偏好保存（写入 `team.json` 的 `prefs`，主题切换不再报错）
- `dsBotApp.dataLocation`：修复设置→通用整页崩溃；`folders`/`team-workspace`/`folder-pick`/`folder-mkdir` 可浏览/新建/切换工作区
- `background-add`/`background-picture`/`set-chat-background`：窗口背景图与 Bot/群聊聊天背景
- `run-stats`：详情抽屉的状态行（turns/速度/缓存/上下文）
- `markdown-image`：Markdown 与工作区图片显示
- `file-download`：文件卡片下载（工作区/消息附件）
- `thinking`：思考时长
- `duplicate-bot`/`set-main`/`set-flags`/`dismiss-view`：Bot 复制、主 Bot、置顶隐藏、关闭卡片
- `presets`：映射到 opencode `/agent` 列表，选择预设会切换会话 Agent
- `provider-test`/`provider-add`/`provider-models`：Provider 连接测试；自定义 OpenAI 兼容服务商写入 opencode `opencode.json` 并 reload
- `session-fork`：分支会话并创建对应 Bot
- `engine-account-state`/`schedules`/`session-controls` 等 DSH 主机调用返回稳定空结果；经典 Agent 模式、账户登录、用量/插件、语音输入等残留入口已隐藏

### opencode 已有接口的新入口

- 会话分支：`session-fork`（引擎 + 顶栏工具栏按钮）
- 会话导出/导入：`session-export`/`session-import`（自动重映射会话与消息 ID，可重复导入；关于页「会话备份」）
- VCS / worktree：`vcs-info`、`worktree-list`、`worktree-create`、`worktree-remove`、`worktree-switch`（改动抽屉头部显示分支与 worktree 选择/创建）
- 定时任务：`automation-list`/`automation-create`/`automation-update`/`automation-delete`/`automation-action`（对应 opencode `/experimental/automation`，顶栏工具栏「定时任务」抽屉）
- 终端/文件接入 DS Bot 原生右侧工作区；定时任务恢复 DS Bot 原生页面与入口；自建头部/右下角入口全部移除

## 仍未对接（81）

- **DS Bot 云端/宿主专属（不计划接入）**：`chatgpt-*`、`deepseek-services*`、`local-agents`、`browser-*`、`speech-*`（听写/语音按钮已隐藏）、`memory-*`、`learning-answer`、`private-release`、`avatar`、`image`、`hello`
- **团队调度/旧 UI 协议**：`abandon-work`/`cancel-work`/`resume-work`/`resume`/`recover-session`、`bot-task-*`、`bot-steer-queue`、`bot-move-to-background`、`task-*`、`goal-*`、`exchange*`、`group-relay-replies`、`resume-room-pause`、`side-*`、`btw-delete`、`view-reply`、`changes-check`、`usage`
- **经典 Agent 模式依赖**：`add-agent` 及 `agent-*`、`remove-agent`/`stop-agent`、`session-trace`/`session-subagents`/`session-mentions`、`stop-subagent`；该模式入口已隐藏
- ~~上游旧定时任务页协议 `schedule-*`~~：已映射 opencode automations，原生 设置→团队→定时任务 / Bot 设置卡片 / `+` 菜单可用
- **其他**：`section-*`（侧栏分组，当前无 UI）等

## 非契约的交付项

- 已完成：托盘以外的主要交付体验（单实例可由启动器加互斥量，尚未做）、更新清单签名/暂存、开机自启、单文件独立 exe 与运行时在线安装
- 未做：托盘图标、单实例聚焦、更新渠道（stable/beta）、增量更新、代码签名、完整 i18n/无障碍

## 运行时自动识别与在线安装

独立版/精简版不带 opencode CLI 时，引擎按以下顺序识别本机运行时：

1. `OCBOT_OPENCODE_BIN` 环境变量
2. 引擎同目录 / `resources/opencode/`
3. `%APPDATA%\OCBot\runtime\opencode-cli.exe`（本程序自动安装的副本）
4. `%LOCALAPPDATA%\Programs\OpenCode Rune\opencode-cli.exe`
5. `%APPDATA%\rune-opencode\cli\<version>\opencode-cli.exe`
6. 常见 opencode 安装目录与 `PATH`

都找不到时，从默认来源 `https://anoma.ly/release/opencode/desktop-rune/dev/windows-x64`（可用
`OCBOT_RUNTIME_URL` 或 `settings.json` 的 `runtimeUrl` 覆盖，`OCBOT_RUNTIME_SHA256`/`runtimeSha256` 可选校验）下载 zip，
解压 `opencode-cli.exe` 到数据目录的 `runtime/`，执行 `--version` 验证后启动。
下载/解压进度写入 `runtime-status.json`，启动器首次运行时先显示安装进度页，就绪后自动进入界面。

## UI 上的表现

未实现的 endpoint 返回：

```json
{ "ok": false, "error": { "code": "bot/not-implemented", "message": "..." } }
```

引擎日志会记一行 `unimplemented endpoint`。

<!-- contract-counts -->

| 项 | 数量 |
| --- | --- |
| DS Bot 契约端点 | 201 |
| 已对接 | 61 |
| 已删除（返回 `bot/unsupported`） | 63 |
| 未对接（返回 `bot/not-implemented`） | 77 |
