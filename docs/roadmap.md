# 路线图

> 排期以「一名熟悉 Rust + Node 的工程师」为基准，单位为人周，含联调但不含上游发版等待。
>
> 功能取舍与逐阶段改造顺序见 [rework-plan.md](rework-plan.md)；群聊的语义与轮次算法见 [group-chat.md](group-chat.md)。

## P0 骨架（本轮）

**目标**：仓库可构建、进程可启动、协议有文档，但没有业务。

- [x] 目录与清单（Cargo workspace、npm workspaces）
- [x] `docs/architecture.md`、`docs/api-mapping.md`、`docs/ui-contract.md`
- [x] 引擎占位：`/healthz`、`/api/bot` 返回 `bot/not-implemented`、SSE 保活
- [x] Rust 占位：`ocbot-shell` 启动打印、引擎握手解析
- [x] UI 构建壳：Vite 配置草案、桥接垫片草案
- [x] 脚本：拉源码、引导、开发、构建

**验收**：`cargo build` 通过；`bun run apps/engine/src/index.mjs` 后
`curl :<port>/healthz` 返回 JSON；`curl -N :<port>/api/bot/feed` 能看到 `hello`。

## P0.5 插件形态验证（1–2 周，可选但推荐）

**目标**：不写 Rust，把真实 DS Bot UI 跑起来，验证投影层。

- [x] `plugins/ocbot/`：App 半边启动引擎，Window 半边用 `AddWindow` + `ui.embed`
- [x] `scripts/install-plugin.ps1`
- [x] UI 构建（真实 DS Bot 源码，1162 个依赖包，2–3 秒出产物）
- [x] `state` / `chat` / `send` / `stop-chat` / session follow 跑通真实 opencode
- [x] 在浏览器中验证：真实会话历史、用户气泡、Bot 回复都能渲染
- [x] 修掉历史重复渲染（`earlier` 不再返回全量历史）
- [x] 真流式：订阅 opencode `/api/event` 的 `session.text.delta`，发 `assistant-stream` 帧
- [x] 模型目录：`/api/config` → `state.models`，`update-bot` 切换 opencode session 模型
- [x] 装进真实 Rune 插件目录（`%APPDATA%\rune-opencode\plugins\ocbot`，重启后验收信任提示）
- [x] 引擎自托管 `opencode serve`（插件不再依赖外部 4096 实例，停掉后健康仍为 true）
- [x] 工作目录同步：插件把 `Sessions.Routed().directory` 发给引擎，会话用 `move` 落到项目目录
- [x] 审批：`permission.asked` → `state.work.approvals` → `approval-answer`（已在面板点击「允许一次」实测）
- [x] 提问 / 表单：`form.created` → `state.questions` → `answer-question`（面板里点选项实测通过）
- [x] 工具卡片：`tool/call` + `tool/result` 投影；构建期转换让 Bot 模式也显示（面板里看到 execute 卡片）
- [x] `Always allow`：`save` 范围映射成审批卡第三按钮，实测第二次读取不再询问

**验收**：`mod+shift+o` 打开 OC Bot 窗口，能发消息并看到流式回复。

**价值**：在投入 Rust 壳之前，先把全项目风险最高的部分（opencode → DS Bot 投影）
验证掉；插件与独立壳共用同一份引擎与 UI。

## P1 MVP 竖切（4–6 周）

**一句话**：一个 Bot、一个会话，能发消息、看到流式回复、能停止、能审批。

范围：

1. **壳**
   - 最小 Rune 应用：窗口 + 托盘 + 更新器 + 一个 `browser-pane` 全窗口表面
     （直接组合 `browser-pane`；不 fork `apps/desktop`，原因见架构 §5.1）
   - `ocbot-engine-host`：spawn、握手、健康检查、崩溃重启、退出清理
   - CEF tab 指向引擎；外链走系统浏览器
2. **引擎**
   - `opencode/client.mjs`：session 列表/创建、prompt、message 列表、interrupt、
     permission reply、event 订阅
   - `team.json`：单 Bot 记录 + `botId ↔ sessionId`
   - `state`、`chat`、`send`、`stop-chat`、`models`、`approval-answer`、
     `answer-question`、`create-bot`、`delete-bot`
   - feed：`hello`、`revision`、`live`、`stream`、`lost`
   - session follow：opening + `user/message` + `assistant/message`
3. **UI**
   - 用上游源码构建出可运行的 `ui/dist`
   - `bridge.js` 覆盖 `systemLanguage`、`notify`、`setBadge`、`ready`
   - 去掉启动窗口依赖（`dsBotApp.ready` 空实现）

不做：群聊、附件、多 Bot、记忆、日程、连接器。

**验收**

- 新建一个 Bot，发「你好」，看到逐字回复，点停止能中断。
- 权限请求出现时能批准/拒绝，结果回到会话。
- 断网/杀引擎后 UI 显示断线并在引擎重启后自动恢复。
- 冷启动到可输入 ≤ 5 秒（不含 CEF 首次下载）。

**风险**：UI 与 DSH 客户端包耦合可能让「最小构建」失败。先做 1 周构建 spike。

## P2 团队（6–8 周）

- 多 Bot：roster、侧栏、未读、在线状态
- 群聊：`create-room`、`room-chat`、成员委派、群内消息汇聚
- Bot 设置：模型、思考强度、指令、权限、头像
- 附件：`stage-image`、`stage-file`、拖拽、粘贴
- 历史：`earlier` 分页、`new-part`、会话恢复
- usage / 运行统计
- 壳：托盘、通知点击打开会话、角标、单实例

**验收**：DS Bot 的「团队」主流程可用；两个 Bot 能在群里协作完成一次任务。

## P3 完整度（8–12 周，按需）

按用户价值排序，不追求 209 个 endpoint 全覆盖：

1. 工作区面板（文件树、预览、拖出）
2. 日程 / 定时任务
3. 技能与提示词库
4. 记忆（需要设计新的存储，不复用 DSH 的）
5. 连接器（OAuth、邮件）
6. 主题与外观

## 不做

| 项 | 原因 |
| --- | --- |
| Electron 主进程 | 与 Rune 壳重复 |
| DSH 宿主服务 | 运行时换成 opencode |
| 手机端 / IM / 电话配对 | 需要公网与鉴权体系，超出桌面产品范围 |
| 远程访问 / 多用户 | 安全模型完全不同 |
| Bot 浏览器自动化面板 | Rune 的 CEF 是给 UI 用的，不是给 Bot 用的 |
| computer-use | 平台差异与权限成本高 |
| 密钥保险库 | provider key 归 opencode |
| 第三方 DS Bot 插件兼容 | 插件 API 绑定 DSH |

## 里程碑检查点

| 检查点 | 判据 |
| --- | --- |
| M0 | 骨架可构建，文档评审通过 |
| M1 | 单会话竖切可用（P1 验收全过） |
| M2 | 团队主流程可用（P2 验收） |
| M3 | 可发布安装包，自动更新可用 |

## 待决问题

1. **opencode 版本策略**：跟随 stable 还是固定 commit？影响客户端兼容测试成本。
2. **Bun 还是 Node 打包**：Bun 单文件更省事，但需验证 Windows 签名与杀软误报。
3. **团队状态存储**：JSON + 原子写 vs `bun:sqlite`。P1 用 JSON，P2 视并发再定。
4. **UI 升级节奏**：DS Bot 上游迭代快，需要固定的「升级 + 回归」窗口。
5. **品牌与许可**：DS Bot 是 Apache-2.0，需保留 NOTICE；产品名与图标需原创。
