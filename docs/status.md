# 现状（2026-12-16）

> 给接手的人：这份文件是“现在能做什么、还差什么”的唯一入口。
> 设计与取舍见 [rework-plan.md](rework-plan.md)、[group-chat.md](group-chat.md)、[updates.md](updates.md)。

## 已交付

### 壳与分发

- 独立程序 `OCBot.exe`：启动引擎 → 等端口 → 开 Edge app 窗口 → 退出；引擎 900 秒无请求自退
- 单文件独立 exe `OCBot-Standalone-0.1.0.exe`：内嵌引擎+UI，首次运行解压到 `%APPDATA%\OCBot\app\<version>`
- 运行时自动识别：环境变量/同目录/Rune 安装/常见目录/PATH/`%APPDATA%\OCBot\runtime`；未找到时显示安装进度页并在线下载安装 opencode CLI
- 完整版 143 MB / 独立版 30 MB / 单文件 exe 98 MB；Inno 安装包、zip、版本化 release + 签名清单
- 更新：启动器后台检查 + 下载 + sha256 校验 + 暂存；关于页「检查更新」；`apply-update.ps1` 显式替换
- 插件形态（Rune）保留，端口 17831 / 数据独立

### 引擎（opencode ↔ DS Bot 契约）

- 会话：`state` `chat` `send` `stop-chat` `earlier`（跨 part 翻页）
- 历史：全量打开 + 最新页轮询，序号稳定（长会话不再冻结）
- 流式：SSE follow、断线重连、错误分级（`bot/unsupported` / `unavailable` / `stale`）
- 审批与提问：`permission.asked` → 审批卡；`form.created` → 问题卡
- 附件：`stage-image` `stage-file` `file-text`；图片带预览、文件带卡片
- 模型：`providers` 列表、`provider-key` 保存（opencode credential）、`efforts` 推理强度并落到 model variant
- 工作区：`workspace-list` `workspace-read` `workspace-watch`（路径逃逸被拒）
- 群聊：创建/删除、`everyone` 模式、`admin` 模式 + `@点名`、实时追加、群记录持久化、
  群搜索（`Ctrl+Shift+F`）、群设置页（改名/公告/模式/成员/背景/删除）、群待办接口
- 撤销 / 压缩：头部工具栏 `↺`（两次点击确认）与 `⤵`；撤销会刷新窗口以丢掉被删消息
- 命令与 Agent：头部工具栏 `⌘`，列出 opencode 的 Agent 与斜杠命令，可直接切换/运行
- 额度 / 技能 / MCP：关于页一行显示额度百分比、技能数与 MCP 数
- 改动 / VCS：头部工具栏 `±` 打开，列出当前会话改动文件与 diff；头部显示当前分支与 worktree 选择/创建
- 分支 / 导出导入：头部工具栏 `⑂` 创建分支 Bot；关于页「会话备份」可导出当前对话、导入会话文件
- 定时任务：头部工具栏 `◷`，基于 opencode `/experimental/automation` 列表/新建/暂停/恢复/立即运行/删除
- 偏好与背景：`set-prefs` 生效；外观窗口背景图与 Bot/群聊聊天背景可用；Provider 详情可测试连接，可添加 OpenAI 兼容自定义服务商
- 终端：底部抽屉（`Ctrl+`` 或头部工具栏 `>_`）。默认命令模式（一行一条，结果回显）；
  切「交互」得到真实的 cmd PTY（`Bun.Terminal`），可 `cd`、连续输入、Ctrl+C；
  前端是字符网格（光标定位、擦除、插删行、滚动区、备用屏）+ 16 色 SGR，vim 等全屏程序可用
- 启动：默认不在宿主启动时弹窗；插件 `autoWindow` 需显式设为 true；独立程序支持 `--no-window`（只起引擎）
- 启动：关于页「开机自启」，写用户 Startup 文件夹里的快捷方式（无需管理员）
- 用量：关于页「用量（全部会话）」：token、花费、会话、提问、步骤、活跃天、14 天活跃度；
  另有「近 24 小时」，由引擎每 5 分钟采样 opencode 总量并记账（只能从启动后开始）

### 界面（构建期裁剪 third_party，不改进源码）

- 设置 6 组：概览 / 通用 / 外观 / 模型 / 团队 / 关于 OC Bot
- 移除不可用入口：连接器 / IM / 手机 / API / 密钥 / 本地 Agent / 能力 / 遥测 / 更新器 /
  用量 / 插件 / 群设置页；新建菜单移除 DSH Agent；创建 Bot 隐藏本地 Agent、预设、头像库；
  隐藏经典 Agent 模式、语音输入、定时任务旧入口、Bot 设置里无宿主的能力卡片
- 窗口自建入口全部移除；使用 DS Bot 原生位置
- 品牌统一为 OC Bot；关于页注入更新/用量/开机自启/会话备份/额度技能 MCP 行

## 本轮接入（2026-12-16）

- 契约最新：已对接 **86**、已删除 60、未对接 **55**（总 201）
- 记忆系统：11 个 `memory-*` 端点 + 原生 Memory 面板/历史/撤销/固定/移动，`state.memory=true`
- 旁支对话：`side-new/ask/cancel/close` + `btw-delete`，`/side` 与侧栏旁支面板可用，`state.sideChats` 实时刷新
- 原生 Usage 页恢复（`usage` 端点 + 60 秒采样小时台账，按浏览器时区返回行）
- Sidebar 分区持久化（`section-save/order/delete`、`sectionId`、`pin-order`）
- 头像库（`avatar-library/import/delete`、`avatar`），创建/设置 Bot 与群聊头像可用；请求体上限 8 MB
- `changes-check` / `workspace-changes` 后端已备（逐轮 Changes 卡片事件待补）
- 构建期裁剪减少：Usage 页恢复、create-bot 上传/头像库按钮恢复、settings-overview 用量卡片恢复

## 追加接入（2026-12-16 晚）

- 原生 Changes 卡片：`history.view` 注入 `workspace/changes`，`ChangesCard` → 右侧 `ChangesReview` 可看汇总/逐文件 hunk（显示会话累计 diff）
- 上下文：`session-controls` 返回 `contextPressure`/`contextBreakdown`，输入框原生 ContextMeter 可用；`run-stats` 增加 `contextBuckets`/`instructions`，详情状态行显示摘要
- MCP：`mcp-list` 解析修复，新增 `mcp-save/delete/connect/disconnect`；关于页 MCP 服务器管理卡片（本地命令/HTTP、连接/断开/删除）
- 新 API：`session-instructions*`、`session-inbox*`、`session-skill`、`workspace-write`、`workspace-find`
- 启动器：原生托盘图标（打开/退出菜单）+ 单实例：第二次启动聚焦/恢复已开窗口或重新打开，引擎空闲退出后可自动重启；Edge app 使用独立 profile `%APPDATA%\OCBot\edge`，已实测托盘重开

## 第三批接入（2026-12-16）

- Files 预览新增编辑模态框（Ctrl+S 保存 -> workspace-write -> 自动重载）
- 正常聊天 `/` 菜单列出 opencode 技能；发送 `/<技能名>` 激活 session-skill
- 群设置待办卡片可新增待办（roomTodoAdd -> room-todo）
- 关于页权限规则卡片（permission-list/permission-delete，二次确认撤销）
- 托盘支持 TaskbarCreated 重挂与高 DPI 小图标提取

## 第四批接入（2026-12-16）

- 定时任务提示词任务显示最近运行摘要并支持立即运行，引擎 schedule-run 返回 {result, view}
- 真实模型 E2E 通过：写文件、Changes 事件、上下文桶/压力分解、权限列表接口

## 2026-12-16 修复启动崩溃

- 修复 `sessionSkills` 重复动作导致的会话视图启动崩溃（无法加载这段对话）
- 启动器增加命名互斥量，避免双击并发启动两个实例/引擎

## 第五批接入（2026-12-16）

- 关于页「后台任务」卡片（job-list/job-cancel，取消运行中任务）
- 关于页「指令条目」卡片（Main Bot 会话 instructions/entries 增删改）
- 正常聊天 ContextMeter 弹层增加压缩会话按钮（sessionCompact -> session-compact）

## 第六批接入（2026-12-16）

- 关于页「仓库」卡片：分支、review base、改动文件、初始化仓库（vcs-base/vcs-diff/vcs-init）

## 交付产物收敛（2026-12-16）

- `dist/` 只保留 3 个产物：`OCBot-Setup-0.1.0.exe`、`OCBot-Standalone-Setup-0.1.0.exe`、`OCBot-Standalone-0.1.0.exe`
- 一键构建脚本 `scripts/package-three.ps1` 会在安装包编译后清理中间目录/zip/旧文件
- 任务栏图标清晰度：新增 SVG + 32/48/64 PNG + 10 尺寸 ICO，favicon 链接带 `?v=4` 破缓存

## 第七批接入（2026-12-16）

- 关于页「产物与媒体」卡片：artifacts / blobs 列表、图片缩略图预览与下载（artifacts-list/blobs-list/blob-read）

## 第八批：设置页按 DS Bot 布局整理

- 关于 OC Bot 页清理为 DS Bot 原生布局（更新 + 链接）
- 自定义工具集中到 Settings → Tools → OC Bot Tools 原生样式页面

## 第九批：模型服务商配置修复

- 自定义服务商新增/编辑模型编辑器恢复
- 添加服务商预置 OpenAI 兼容服务商列表
- 版本号升级到 0.1.1

## 第十批：OpenCode Go 服务商详情修复

- OpenCode Go 详情页显示模型列表与模型数量
- 连接测试返回值修复
- 版本号升级到 0.1.2

## 第十一批：发送消息报错修复

- 消息 ID 加 msg_ 前缀
- 版本号升级到 0.1.3

## 第十二批：启动加载优化

- 启动 state 立即返回，模型目录后台加载
- modelsKey 使用目录签名并自动刷新

## 第十三批：任务栏图标修复

- 使用 OpenCode Rune 图标资源
- 启动器设置 Edge 窗口任务栏图标

## 第十四批：发送返回契约修复

- send 成功返回布尔 true，修复未确认送达提示
- 版本号升级到 0.1.4

## 已知问题

| 问题 | 影响 | 位置 |
| --- | --- | --- |

| 小时用量只能从现在记 | opencode 没有历史小时数据，台账从本次启动起按 60 秒采样累计（打开 Usage 页会立即采样） | `usage.mjs` |
| 原生会话内 Changes 卡片没有 UI 事件 | `workspace-changes` 端点可用，但 opencode 不提供逐轮 diff 事件，会话里不会自动出现 Changes 卡片 | `project.mjs` / `bot.mjs` |
| 子会话视图未做 | 子 agent 过程只在工具卡里可见 | classic UI 依赖 |
| 更新只支持整包 | 无增量、无签名以外的校验 | `updates.md` |

## 验证方式

```powershell
# 构建
powershell -ExecutionPolicy Bypass -File scripts\package.ps1
powershell -ExecutionPolicy Bypass -File scripts\package.ps1 -Slim
# 安装包
iscc packaging\ocbot.iss ; iscc /DSlim=1 packaging\ocbot.iss
# 冒烟（旁路端口，自动清理）
powershell -ExecutionPolicy Bypass -File scripts\smoke.ps1
# 发版
powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -BaseUrl https://example.com/ocbot -SignKey keys\update-key.pem
```

手动验收要点：

1. 启动后能发消息、看到流式回复、工具卡、审批
2. 拖一张图 → 气泡显示缩略图 → 模型能描述它
3. 设置 → 模型：能看到 Provider 与模型数
4. 详情面板：思考强度滑杆能改，`state.bots[0].effort` 跟随
5. 新建 → 新建群聊：选管理员与成员；普通消息只有管理员回，`@成员` 只叫该成员

## 上游同步（2026-12-15）

- DS Bot 从 0.4.6 升级到 **0.4.12**（`third_party/DS-Bot`，旧版备份在 `_downloads/DS-Bot-prev`）
- 契约端点 201 个（旧版 209）：已对接 **61**、已删除 63、未对接 **77**（本轮补齐 set-prefs、背景、run-stats、markdown-image、file-download、thinking、duplicate-bot、presets、session-fork、provider-add/models/test、dismiss-view、set-main、set-flags、folders、schedules/schedule-* 等）
- 构建期 9 个转换全部仍然匹配；新增一处：`about.js` 的 `whenText` 内联，使 feedback 不再出 chunk
- 默认端口从 47831/47832/47833 迁到 **17831/17832/17833**（本机 45000–48999 被 WSL/Hyper-V 预约占用）；启动器仍保留动态回退

## 单文件 exe 缓存修复（2026-12-15）

- 问题：单文件 exe 以固定目录 `%APPDATA%\OCBot\app\0.1.0` 缓存解压内容，且启动器会复用任意占用 17832 的旧引擎；新构建仍命中旧缓存/旧进程，导致界面、图标、无控制台等更新不生效
- 修复：构建期生成 `build-id`（引擎与 UI 内容哈希 + 构建标识），单文件解压到 `app\<version>-<build-id>`；旧版本目录清理；启动器读取 `/healthz` 的 `build` 字段，只有同一构建才复用已有引擎，否则使用新端口启动
- 引擎 `/healthz` 返回 `build`；启动器传入 `OCBOT_BUILD_ID`
- 已清理旧 `app\0.1.0` 缓存与旧进程；实测新单文件 exe 解压到带 build-id 的新目录，UI 无自建工具栏、含 favicon、healthz build 匹配

## 本轮验收（2026-12-15 第二轮）

- 移除全部自建悬浮/头部入口；终端与文件回到 DS Bot 原生右侧工作区（`/files`、`/terminal`、`+` 菜单），定时任务回到原生 设置→团队→定时任务 / Bot 设置卡片 / 输入框 `+` 菜单
- 引擎按 DS Bot 原生协议实现 `workspace-list`（分页/root）、`workspace-read`（byteLimit/offset）、`workspace-search`、`terminal-*`（含 `terminal`/`terminal-exit` feed 事件、rename/clear）以及 `schedules`/`schedule-*`（映射 opencode automation）
- 应用图标：`packaging/ocbot.ico` 写入启动器/单文件 exe 资源，安装包设置 `SetupIconFile`/`UninstallDisplayIcon`，页面增加 favicon/PNG 图标
- 启动时隐藏所有控制台窗口：启动器调用 curl/powershell/tar 统一使用 `CREATE_NO_WINDOW`，引擎子进程保持 `windowsHide`

## 本轮验收（2026-12-15）

- `scripts/check-ui.ps1` 通过；`node --check` 各改动文件通过；`cargo build -p ocbot-launcher --release` 通过
- 单文件独立 exe 在隔离环境实测：解压内嵌引擎/UI → 未找到本机运行时 → 自动安装（本地 zip 同样内容，30 秒内）→ 启动 opencode → `/healthz` opencode=true
- 接口实测：`set-prefs`、`folders`、`team-workspace`、`background-add/picture`、`set-chat-background`、`run-stats`、`thinking`、`markdown-image`、`duplicate-bot`、`session-fork`、`session-export/import`（重复导入 ID 重映射）、`vcs-info`、`worktree-list`、`automation-*`、`provider-add/detail/save/remove`、`provider-test` 通过
- 界面实测：设置→通用不再崩溃；外观切换无报错；Bot 设置隐藏死卡片、预设/工作文件夹加载正常；头部工具栏 7 个入口无遮挡；定时任务面板可新建/显示任务；关于页 5 行齐全
- 打包：`OCBot-Standalone-0.1.0.exe`（98.2 MB）、`OCBot-Standalone-Setup-0.1.0.exe`、`OCBot-slim-win-x64.zip` 已生成

## 验收记录（2026-12-05）

- 静态：25 个引擎 JS 全部通过 `node --check`；UI 117 chunk、`check-ui` 通过；启动器 `cargo build` 通过
- 接口矩阵（旁路 47899，源码引擎）：31/31 通过，覆盖鉴权、health、UI、state、chat、
  unsupported/not-implemented、providers/provider-detail/efforts、provider-save 拒绝、
  usage 三项、settings 读写、update-check、autostart、workspace 读与路径逃逸、终端（源码模式
  正确返回 `bot/unsupported`）、房间创建/行/待办/搜索/改名/删除、Bot 建删
- 打包引擎终端：PTY 打开、输入输出、关闭均通过
- 界面：设置 6 组；关于页更新/用量/开机自启三行齐全；模型页显示 Provider；终端命令模式与
  交互模式均可用；群聊用户消息 + 管理员回复渲染正常，无重复气泡
- 打包：两版安装包重建，`smoke.ps1` 8/8 通过

发现并修复：源码模式调用 `terminal-open` 时报 “could not be started”，改为明确的
`bot/unsupported`（提示需要打包引擎）。

## 建议的后续顺序

1. 群聊 P3（待办、搜索、管理员未点名提示）—— 与现有后端一致，风险低
2. 修乐观气泡 —— 需要读客户端 `useRoomChat` 的匹配逻辑
3. 终端 —— 先定右栏入口，再谈 PTY
4. 用量台账 —— 需要单独设计数据来源与保留期