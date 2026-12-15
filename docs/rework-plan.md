# 改造计划

> 依据：[gaps.md](gaps.md) 的 209 → 16 端点差异，以及 `third_party/DS-Bot` 的实际目录结构。
> 排期以一名熟悉 Node + Rust 的工程师为基准，单位人周。

## 进展

| 阶段 | 状态 | 结果 |
| --- | --- | --- |
| S0 护栏 | ✅ | `ui/features.json`、`ui/ocbot-features.mjs`、`scripts/check-ui.ps1`；引擎 `bot/unsupported` |
| S1 删除 | ✅ | 设置导航 13 → 8 项；chunk 133 → 123；10 个页面模块不再产出 |
| S2 正确性 | ✅ | 历史改为「全量打开 + 最新页轮询」，串流序号稳定；错误分级实装 |
| S3 日常 | ✅（用量除外） | 附件、Provider 列表与 Key、推理强度已完成；用量页面暂时移除 |
| S4 结构性 | 进行中 | 工作区文件树/读取、群聊后端已接；群聊界面、终端、子会话待做 |
| S5 打包 | 进行中 | `scripts/smoke.ps1` 已加；自动更新未做 |

S4c：新建菜单里的「新建群聊」「添加 DSH Agent」与创建对话框里的「本地 Agent / Agent 预设 /
上传照片 / 头像库」都指向未接的能力，已按构建期规则隐藏。实测「新建 Bot → Helper」成功出现在
state，随后 `delete-bot { id }` 删除成功（顺带验证了修好的 id 兼容）。

S4b：Plugins 页也是死入口（`plugins-list` 未实现，页面上还有 DSH 专属的插件源/引擎诊断），
已从构建移除。新增 `scripts/smoke.ps1`：在旁路端口启动打包后的引擎，检查健康、state、chat、
`bot/unsupported`、UI 与 feed，然后自行清理。

S4a 实测：`workspace-list` 返回 19 个根目录项、`workspace-read` 正确识别 markdown 并读回内容、
`../package.json` 被拒（路径逃逸）；详情面板的思考强度滑杆从 High 拖到 Medium，
`state.bots[0].effort` 随之变化（顺带修好了 `update-bot`/`delete-bot` 只认 `botId` 的旧问题）。

S3b 实测：设置 → 模型 显示 `OpenCode Go · 1 个模型`；`efforts` 返回 `[low, medium, high]`，
`update-bot { effort }` 持久化并切换 opencode 的 model variant。
用量页已从导航移除：opencode 没有现成的按小时台账，需要单独设计（见下方剩余项）。

S3a 实测：图片与文本文件都能作为附件发送，模型能读到内容（图片答对颜色、文件答对内容）；
消息气泡显示缩略图与文件卡。错误映射改为 4xx → `bot/invalid`，并在启动器下把引擎日志写到
`%APPDATA%\OCBot\engine.log`。

S2 实测：377 事件的长会话两次快照序号完全一致；滑动窗口（400 消息模拟）旧序号不变、新事件续号；
杀掉 opencode 后 `state` 返回 `bot/unavailable`，健康检查 `opencode:false`。
revert 未做：DS Bot UI 没有对应入口，等 S4 的会话管理一起设计。

S1 实测：设置只剩 概览 / 通用 / 外观 / 模型 / 团队 / 插件 / 用量 / 关于 OC Bot；
账户菜单去掉连接器与定时任务；概览页去掉连接、工具、定时任务三块；
设置搜索不再出现被删页面；`secret-set` 等返回 `bot/unsupported`。

## 0. 取舍原则

三个圈，从外到内决定去留：

1. **opencode 有、日常要用** → 补齐（翻译层工作，风险低）。
2. **opencode 有、但产品要先设计** → 暂时移除界面，等设计完成再打开（feature flag）。
3. **DS Bot 云端/自有服务，opencode 没有** → 永久删除（界面、入口、文案一起删）。

两条硬约束：

- `third_party/` 只读。所有删除都在构建期完成：模块被替换成桩、导航表被过滤。
- 删除必须**连入口一起删**。留着点了报错的按钮，比没有这个功能更糟。

## 1. 功能决策表

### A. 补齐（opencode 有对应路由）

| 能力 | DS Bot 端点 | opencode 路由 | 阶段 |
| --- | --- | --- | --- |
| 附件 / 拖文件 / 粘贴 | `stage-file` `stage-image` `file-text` `file-download` | `fs/read` `fs/list` `blob` `media`，prompt file part | S3 |
| 图片查看 | `image` `view-reply` `markdown-image` | `experimental/media` `blob` | S3 |
| Provider / API Key | `providers` `provider-*` `chatgpt*` | `provider` `provider/{id}` `config` `credential` `auth/connect` | S3 |
| 推理强度 | `thinking` `efforts` `presets` | session `model.variant`、`experimental/flag` | S3 |
| 用量 | `usage` `usage-summary` `run-stats` | `experimental/session/stats` + message tokens | S3 |
| 长会话翻页 | `earlier`（空实现） | `session/{id}/message` 分页 | S2 |
| 回退 / 恢复 | `abandon-work` `resume-work` `cancel-work` `resume` `recover-session` | `session/{id}/revert` `revert/commit` `compact` `session/active` | S2 |
| 子会话 | `session-trace` `session-subagents` `session-mentions` | `session/{id}/fork` `context` `diff` | S4 |
| Agent 管理 | `add-agent` `agent-*` `remove-agent` | `agent` `agent/{id}` `session/{id}/agent` | S4 |
| 工作区 / 变更 | `folders` `folder-pick` `team-workspace` `changes-check` | `project` `vcs/*` `worktree` `location` | S4 |
| 终端 | （UI 页面已有） | `pty` `shell` `experimental/session/{id}/terminal` | S4 |
| 技能 / 插件 | `skill` `plugins-*` | `skill` `plugin` `plugin/check` `plugin/update` | S4 |
| 联网搜索 | 走工具卡 | `websearch` `websearch/provider` | S4 |

### B. 暂时移除（flag 关闭，设计完成后再开）

| 能力 | 端点 | 为什么要等 |
| --- | --- | --- |
| 群聊 / 多 Bot | `create-room` `update-room` `room-chat` `room-todo` `room-progress` `group-*` `delete-room` `stop-room-work` `resume-room-pause` | 需要定义多 Bot 发言与委派规则 |
| 定时 / 后台 | `schedules` `schedule-*` `background-add` `set-chat-background` | 需要定义任务归属与并发 |
| 记忆 | `memory-*`（10 个） | 需要自建存储与召回，opencode 无对应 |
| 语音 | `speech-*`（5 个） | 依赖 `experimental/voice`，优先级低 |
| 浏览器面板 | `browser-frame` `browser-wait` `browser-result` `browser-takeover` `browser-give-back` `browser-stop` | 依赖宿主 browser-pane |
| DeepSeek 服务 | `deepseek-services` `deepseek-synthesize` | 与 opencode 的 provider 模型重叠，先砍 |
| 反馈 | `feedback` | 无后端，暂时下线 |

### C. 永久删除（DS Bot 自有服务，不做）

| 组 | 端点 |
| --- | --- |
| 密钥库 | `secret-*`（11） |
| 第三方连接器 | `connector-*`（11） |
| 邮件 | `mail-*`（6） |
| 手机配对 | `phone-*`（4） |
| IM 接入 | `im-*`（7） |
| 开放 API | `api-set` `api-token-*` `api-audit*`（6） |
| 能力审批 | `capability-*` `bot-capability`（3） |
| 遥测 / 诊断 | `telemetry-*`（6）、`diagnostics-*`（4） |
| 更新器 | `update-check` `update-install` `dsh-update-install` `release-notes-claim` `repo-stars`（5） |
| 本机 Agent 托管 | `local-agent-*`（11）——opencode 本身就是这个角色 |
| 头像库 | `avatar-library` `avatar-import` `avatar-delete`（3） |
| 隐私页 | `privacy` 页面 |

合计永久删除约 **89 个端点**，暂时移除约 **45 个**，补齐约 **40 个**，已对接 16 个，
剩余为已对接端点的变体或 UI 内部动作。

## 2. 删除机制（构建期）

`third_party` 不能改，所以删除分三层，全部落在 `ui/` 与 `apps/engine/`：

### 2.1 开关文件 `ui/features.json`

```json
{
  "removed": ["secret", "connector", "mail", "phone", "im", "api",
              "capability", "telemetry", "diagnostics", "local-agent",
              "update", "avatar", "privacy", "feedback"],
  "postponed": ["group", "schedule", "memory", "speech", "browser", "computer",
                "deepseek-services"]
}
```

### 2.2 Vite 插件 `ocbot-features`

三个钩子：

1. `resolveId` + `load`：把 `removed` 的内核模块换成虚拟桩。
   注意桩必须保留被其它模块引用的非页面导出，例如
   `secret-card.js` 的 `KeyIcon`、`feedback.js` 的 `FeedbackIcon`、
   `connectors-page.js` 的 `CONNECTORS_PAGE_CSS`。缺一个就是构建期报错，
   这也是这条规则必须写进 S1 验收的原因。
2. `transform`：过滤 `ds-bot/src/client/settings.js` 里的 `NAV_GROUPS` 字面量，
   删除对应分组与分页；同时过滤 `GROUP_ALIASES`。
3. `transform`：过滤设置搜索面板、侧栏、命令面板、引导 tour 中引用被删页面/分组的条目。

被换成桩的模块不会进入产物，chunk 数量与首屏体积同时下降。

### 2.3 引擎侧

`routes/bot.mjs` 增加 `REMOVED_ENDPOINTS`：命中时返回 `bot/unsupported`
（而不是 `bot/not-implemented`），日志降到 debug。这样现场日志能区分
「永远不会支持」与「还没做」。

### 2.4 验收方式

```powershell
# 产物里不应出现被删模块的 chunk
Get-ChildItem ui\dist\assets -Filter '*secret*','*connector*','*im-page*' -ErrorAction SilentlyContinue

# 点击检查：设置里只剩 Overview / General / Appearance / Models / Bots / Plugins / Usage / About
# 命令：curl -s -X POST :17832/api/bot -d '{"endpoint":"secret-set"}' → bot/unsupported
```

## 3. 分阶段计划

### S0 护栏与基线（1 周）

- [x] 建立 `ui/features.json` 与插件骨架；
- [x] 引擎加 `bot/unsupported`；
- [x] `scripts/check-ui.ps1`：构建后检查产物，命中黑名单即失败；
- [x] 记录基线：chunk 133 个 / 4.8 MB。

**验收**：同样的 UI 功能，同样的构建产物大小；`check-ui.ps1` 通过。

### S1 删除（1.5 周）

按顺序，每删一组跑一次构建与点击验收：

1. [x] Connect 整组：connectors / im / phone / api；
2. [x] Models 里的 local agents、DeepSeek services；
3. [x] Tools 整组：computer / browser / web-search / capabilities / secrets；
4. [x] Team 里的 group chats、scheduled tasks（保留 Bots）；
5. [x] About 里的 privacy / feedback，About 页改名并去掉更新检查；
6. [x] 群聊入口（侧栏、新建菜单、会话 tab）、定时任务入口；
7. [x] Bot 设置里的 local-agent 模型路由、能力开关；
8. [x] 引导 tour 里对应的步骤。

**验收**：

- 设置导航只剩 8 项，每一项都能打开；
- 全站搜索搜 `connector`/`phone`/`secret`/`local agent` 无结果；
- 控制台无 `Uncaught`、无 404 chunk；
- 构建产物中不存在被删模块 chunk；
- 已对接功能（聊天、审批、提问、工具卡、模型切换）回归通过。

### S2 正确性补齐（2 周）

1. **长会话分页**：`chat` 返回最后 N 条 + `earlier` 按游标取更早，
   解决超过 200 条丢消息；
2. **回退与恢复**：`revert` 预览/提交、`resume` 撤销最近一次回退、
   `recover-session` 在引擎重启后接回运行中的会话；
3. **停止语义**：`stop-chat` 区分「停止本轮」与「停止后台任务」；
4. **断线重连**：SSE 断流后从 `after` 续传，UI 不重复不丢失；
5. **错误出口**：`bot/unsupported`、`bot/unavailable`、`bot/stale` 在 UI 上
   分别显示为「不支持」「引擎未连上」「已过期」。

**验收**：500 条历史的会话能滚到第一条；回退一轮后能恢复；杀掉引擎再起，
窗口自动恢复且不重复渲染。

### S3 日常能力（3 周）

1. **附件**：`stage-file` `stage-image` `file-text` → prompt 的 file part，
   拖拽、粘贴、文件选择三条路径；
2. **图片**：`image` `view-reply` `markdown-image` → `blob`/`media`；
3. **Provider**：`providers` `provider-*` → opencode 的 provider/credential，
   支持保存、删除、模型列表刷新；
4. **推理强度**：`efforts` `thinking` `presets` → session `variant`；
5. **用量**：暂缓。`usage` 需要一份按小时的 token/花费台账，opencode 只提供单会话统计，
   页面已先移除，避免死入口。

**验收**：拖一张图能进会话并被模型读到；填一个自定义 provider 的 key 能立即用；
设置里能看到本轮与累计 token；切换推理强度后下一轮生效。

### S4 结构性能力（5–7 周）

按价值排序，可分批交付：

1. **子会话与 Agent**：`session-subagents` `session-trace`、`agent-*` →
   opencode 的子 session 与 agent 路由；UI 复用现有 subagent 视图；
2. **终端**：`pty` `shell` → 现有 workspace-terminal 页面；
3. **工作区**：`folders` `team-workspace` `changes-check` → `project` `vcs` `worktree`；
4. **技能 / 插件**：`skill` `plugin` → 现有 Plugins 页；
5. **群聊 / 多 Bot**（打开 flag）：发言规则与轮次算法见 [group-chat.md](group-chat.md)，按其中的 P1–P4 实施；
6. **定时 / 后台**（打开 flag）：`experimental/automation` `job`。

**验收**：一次任务能派给子 agent 并看到其过程；终端能执行命令；群聊里两个 Bot
能接力完成一件事。

### S5 打包与验收（1 周）

- 更新 `docs/gaps.md` 与本文档的完成状态；
- 精简版/完整版各出一版，跑一遍安装 → 启动 → 聊天 → 附件 → 卸载；
- 加 `scripts/smoke.ps1`：健康检查 + 三个接口 + 一次真实对话；
- README 与 `docs/packaging.md` 同步。

## 4. 里程碑

| 阶段 | 内容 | 人周 | 累计 |
| --- | --- | --- | --- |
| S0 | 护栏与基线 | 1 | 1 |
| S1 | 删除不适合的功能 | 1.5 | 2.5 |
| S2 | 正确性（分页/回退/重连） | 2 | 4.5 |
| S3 | 附件、Provider、用量、推理强度 | 3 | 7.5 |
| S4 | 子会话、终端、工作区、技能、群聊 | 5–7 | 12.5–14.5 |
| S5 | 打包与验收 | 1 | 13.5–15.5 |

S1 结束时产品已经「干净」：没有死按钮，没有点了报错的页面，体积下降。

## 5. 风险与回滚

| 风险 | 应对 |
| --- | --- |
| 桩模块缺少副作用导出，构建报错 | 每个桩先跑 `vite build`，再跑点击验收；导出清单写进 `ui/features.json` 注释 |
| 上游升级后 `NAV_GROUPS` 结构变化，过滤失效 | 过滤用结构匹配而非行号；`check-ui.ps1` 断言导航项数量，失效即失败 |
| 删除入口遗漏（深链、命令面板） | S1 验收里用关键词全站搜索 + 逐项点击 |
| 回退实现破坏会话 | `revert` 只在有快照时允许；失败保持原状并提示 |
| 群聊设计迟迟不定 | flag 常关即可，不影响主线发布 |

回滚方式：`ui/features.json` 里把项从 `removed` 移到 `postponed` 再构建，源码零改动。

## 6. 每阶段完成定义

- 构建通过，`check-ui.ps1` 通过；
- `docs/gaps.md` 对应行更新；
- 手动验收清单全部勾选；
- 提交信息说明「为什么」，一次提交一件事。