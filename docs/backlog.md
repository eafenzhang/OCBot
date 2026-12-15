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


## 五、2026-12-15 升级 0.4.12 后的核查补充

完整清单见 [gaps.md](gaps.md)。这次除原有条目外，核查还发现两类：

**保留界面里已有入口但后端没接（先补）**

- `set-prefs`：外观/通用偏好保存（当前修改主题会报错）
- `dsBotApp.dataLocation`：设置→通用页崩溃；连带 `folders` `team-workspace` `presets` `engine-settings-*`
- `background-add` `background-picture` `set-chat-background`：窗口/聊天背景图片
- `run-stats`、`markdown-image`、`file-download`、`thinking`：详情状态行、Markdown 图、文件下载、思考时长
- `duplicate-bot`、`set-main`：Bot 右键「复制一份」
- `schedules` / `schedule-*`：输入框「+ → 定时任务」入口（可映射 opencode `/experimental/automation`）
- `speech-*`：听写/语音对话按钮（可映射 generate/speech、transcription，或先隐藏）
- `provider-test` / `provider-add` / `provider-models`：Provider 详情「测试」和自定义服务商
- 「经典 Agent 模式」菜单项：会切到 DSH Agent 并报 `add-agent` 未实现；先隐藏或做 classic adapter
- 0.4.12 新增：`session-fork`、`folder-mkdir`、`stop-subagent`

**opencode 有接口、还没入口**

- 会话分支 `POST /session/{id}/fork`（与 backlog #3 合并）
- 会话导出/导入 `/experimental/session/{id}/export`、`/import`（#10）
- VCS / worktree（#9）
- 权限规则 `/permission/saved`、会话收件箱 `/session/{id}/inbox`、技能激活、MCP 管理、文件搜索/写入
- 定时任务/后台任务 `/experimental/automation`、`/experimental/job`
- 自定义 Provider / 凭证 / 集成；默认模型；联网搜索；图片/视频/语音生成
