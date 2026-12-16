# 待办与可接入清单

> 2026-12-07 核查；12-08 完成第 1、2、4、5、6、7、8 项（标 ✅）。依据：opencode 的 `/openapi.json`（163 条路由）与在运行的实例实测。
> 已完成的能力见 [status.md](status.md)。这里只列**还没做、且做得到**的。

## 一、已有数据源、只差界面/按钮（性价比最高）

| # | 能力 | opencode 接口 | 实测 | 需要做的 | 估时 |
| --- | --- | --- | --- | --- | --- |
| ✅ 1 | **撤销上一轮** | `session/{id}/revert`、`revert/stage`、`revert/commit` | 路由存在 | 引擎三个端点 + 输入框旁「撤销」按钮（带确认） | 0.5 天 |
| ✅ 2 | **压缩上下文** | `session/{id}/compact` | 路由存在 | 一个按钮 + 结果提示；长会话救星 | 0.5 天 |
| 3 | **分支会话** | `session/{id}/fork` | 路由存在 | 会话菜单里「从此轮开分支」，切到新会话 | 1 天 |
| ✅ 4 | **斜杠命令** | `command`、`session/{id}/command` | 返回 `init` / `review` / `goal` 等 | 输入框 `/` 菜单，选中后调用 command | 1 天 |
| ✅ 5 | **Agent 选择** | `agent`、`session/{id}/agent` | 返回 `build` 等，带描述 | 详情面板加 Agent 下拉，切换会话 agent | 0.5 天 |
| ✅ 6 | **技能列表** | `skill` | 返回技能 id/名称/描述 | 设置 → 团队 或详情面板只读列表；可附加到 prompt | 1 天 |
| ✅ 7 | **MCP 状态** | `mcp`、`mcp/resource` | 当前为空 | 设置页只读列表 + 连接状态 | 0.5 天 |
| ✅ 8 | **额度显示** | `experimental/usage/limits` | 返回 workspace/go 额度与 usageURL | 关于页用量块加一行「额度」 | 0.3 天 |
| 9 | **分支与 worktree** | `vcs/status`、`vcs/branch`、`worktree` | status 可用（当前干净） | 改动抽屉头部显示分支；worktree 选择 | 1 天 |
| 10 | **会话导入导出** | `experimental/session/{id}/export`、`import` | 路由存在 | Bot 菜单「导出会话」，设置里「导入」 | 1.5 天 |

这 10 项都只依赖现有数据，不需要产品决策。

## 二、需要设计或额外依赖

| # | 能力 | 说明 | 估时 |
| --- | --- | --- | --- |
| 11 | **托盘图标** | 需要原生 Win32（`Shell_NotifyIcon`）或引入 crate；启动器目前无依赖 | 1–2 天 |
| 12 | **单实例** | 双击第二次应聚焦已有窗口而不是再开一个；可用命名互斥量 + 端口探测 | 0.5 天 |
| 13 | **更新渠道** | stable/beta 两条清单，设置里切换 | 0.5 天 |
| 14 | **增量更新** | 整包 183 MB；可做差分 zip（需自建 diff 工具） | 3–5 天 |
| 15 | **代码签名** | 安装包与 exe 签名，消除 SmartScreen 提示；需要证书 | 外部依赖 |
| 16 | **图片/视频生成** | `experimental/generate/{image,video}`，要定入口与用量计费 | 2 天 |
| 17 | **远程机器** | `experimental/machine/*`，把命令/会话派到另一台机器 | 产品级，3–5 天 |
| 18 | **群待办界面入口** | 后端与 `state.rooms.todos` 已就绪；群设置页只显示已有待办 | 0.5 天 |
| 19 | **i18n / 无障碍** | 界面文案已跟随系统语言；补键盘焦点与 aria | 2 天 |
| 20 | **插件模式下 PTY** | 插件用 Node，无 `Bun.Terminal`；需要插件侧换 Bun 或降级提示 | 1 天 |

## 三、明确不做（没有数据源或收益不足）

- **子会话视图**：opencode 统计 `subagents: 0`，没有可展示的会话树
- **每小时用量的历史**：opencode 没有历史小时数据，只能从现在记账
- **DS Bot 云服务**：密钥库、连接器、邮件、手机、IM、API token、遥测 —— 已从构建移除
- **群聊的 relay 协议渲染**：已用 `room-chat` 直读实现，不需要再模拟 DSH 的 `group_relay`

## 建议顺序

1. **撤销 + 压缩**（1 天，天天用得到）
2. **斜杠命令 + Agent 选择**（1.5 天，解锁 opencode 的原生工作流）
3. **额度 + 技能 + MCP**（1.5 天，把设置页补成完整的「关于这台机器」）
4. **分支会话 + 导入导出**（2.5 天）
5. 托盘 + 单实例 + 更新渠道（2–3 天，交付体验）


## 五、2026-12-15 升级 0.4.12 后的核查补充（已执行）

> 2026-12-15 已完成第一、二档主要项，详见 [gaps.md](gaps.md) 与 [status.md](status.md)。

**已补齐**

- 死入口/回归：通用页 `dsBotApp.dataLocation` 崩溃、`set-prefs`、背景图、`folders`/`team-workspace`/`folder-pick`/`folder-mkdir`、`presets` 映射 opencode agents、Provider 测试与自定义 Provider、经典 Agent 模式/语音/旧定时任务等入口隐藏
- 高频端点：`run-stats`、`markdown-image`、`file-download`、`thinking`、`duplicate-bot`、`set-main`、`set-flags`、`dismiss-view`、`session-fork`
- 新功能：`session-export`/`session-import`（关于页会话备份）、`vcs-info`+worktree 列表/创建/切换（改动抽屉头部）、定时任务（opencode automation 抽屉）
- 运行时自动识别 + 在线安装；单文件独立 exe `dist/OCBot-Standalone-0.1.0.exe`

**仍可继续（未做）**

- 契约剩余 81 个：多为已删/云端能力、团队调度协议、经典 Agent 模式与旧定时任务协议
- 交付体验：托盘图标、单实例聚焦、更新渠道 stable/beta、增量更新、代码签名、完整 i18n/无障碍
- 可选：联网搜索设置、MCP 管理写操作、工作区文件编辑/搜索、图片/视频/语音生成、远程机器、群待办界面入口

## 六、2026-12-16 再核查（下一批可接入）

原生 Files/Terminal/Scheduled tasks 接入后，契约剩 77 个未对接端点。优先可做：记忆系统 `memory-*`（2–3 天）、旁支对话 `side-*`（1.5–2 天）、原生 Changes 审查 `workspace-changes`（1 天）、原生 Usage 页（1–2 天）、子会话/跟踪 `session-subagents/trace`（1–2 天）、权限规则（1 天）、Sidebar 分区/头像库（各 0.5 天）、语音/Web 搜索（1–2 天）。

opencode 还没入口的：会话收件箱、上下文用量/指令、文件写入/查找、技能激活、MCP 管理、默认模型/Provider 认证、产物/媒体、后台任务记录、图片/视频/语音生成、VCS 扩展、远程机器。完整表见 [gaps.md](gaps.md)。

## 七、2026-12-16 本轮执行结果

已完成（契约 86 已对接 / 60 已删除 / 55 未对接）：

- 记忆系统 `memory-*` 11 个端点 + 原生 Memory 面板/历史/撤销/固定/移动（本地 `memory.json`）
- 旁支对话 `side-*` + `/side` 与 Bot 侧栏旁支面板、`state.sideChats` 持久化
- 原生 Usage 页恢复（`usage` 端点，60 秒采样台账、按浏览器时区返回小时行）
- Sidebar 分区 `section-*`、`set-flags` 群聊/分区、`pin-order`
- 头像库 `avatar-library/import/delete`、`avatar`，创建/设置 Bot 与群聊头像恢复
- `changes-check` / `workspace-changes` 后端（基于 opencode session diff）；原生会话内 Changes 卡片事件仍待 opencode 提供逐轮 diff

下一批建议：

1. 若 opencode 事件能提供逐轮 diff，补 `workspace/changes` 事件合成，让原生 Changes 卡片可见
2. 文件写入/查找（原生 Files 面板只读，是否开放编辑需产品决定）
3. MCP 管理与默认模型/Provider 认证
4. 会话收件箱、上下文用量/指令条目
5. 托盘图标、单实例聚焦、更新渠道 stable/beta（交付体验）

## 八、2026-12-16 追加执行结果

- 原生 Changes 卡片事件已合成（会话累计 diff；严格逐轮 diff 仍受 opencode 限制）
- 上下文用量：输入框原生 ContextMeter（≥70% 显示）+ 详情状态行上下文桶/指令条目数；session-controls 返回 contextPressure/contextBreakdown
- MCP 管理：引擎 CRUD/connect/disconnect 端点 + 关于页 MCP 服务器卡片（实测添加/删除）
- 新增 API：session-instructions/set/delete、session-inbox/update/delete、session-skill、workspace-write/find
- 托盘图标 + 单实例聚焦/重新打开（启动器 Win32 托盘隐藏窗口）；退出菜单关闭窗口并移除托盘

仍未做 UI：Files 面板编辑（仅后端接口）、技能激活入口、会话收件箱/指令条目管理界面。

## 九、2026-12-16 第三批执行结果

- Files 面板：新增编辑按钮与模态文本编辑器，支持 Ctrl+S 保存（workspace-write）并自动重载
- 技能激活：正常聊天斜杠菜单加载 opencode 技能；发送 `/<技能名>` 时先调用 session-skill 激活
- 群待办：群设置待办卡片新增添加输入框/按钮（roomTodoAdd -> room-todo）
- 权限规则：permission-list/delete 端点 + 关于页「权限规则」卡片（撤销二次确认）
- 托盘：TaskbarCreated 重挂图标、按系统小图标尺寸提取高 DPI 图标

仍待做：真实模型完整会话的 Changes/Context 端到端验收与视觉截图；定时任务对 prompt 任务显示最近运行摘要/支持立即运行（后端已有 last* 字段）；其余见前文 P2/P3。

## 十、2026-12-16 第四批执行结果

- 定时任务提示词任务：显示上次运行摘要，并支持立即运行（`schedule-run` 返回 `{result, view}`）
- 真实模型端到端验收通过：写文件成功、会话 SSE 含 `workspace/changes`、`run-stats` 上下文桶 6 个、`session-controls` 返回压力与 System/Tools/Messages 分解、`permission-list` 正常
- 剩余：新 UI 的人工截图验收、后台任务取消 UI、P2/P3 项
