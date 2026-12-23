# TODO（未完成项）

> **阶段**：已脱离 MVP（2026-05+）。下列为**仍待做**；已实现能力见 `DOC/devNotes/03` §14.7、各专题文档、`DOC/devNotes/README` 归档表、本文 **§已归档**。

## P0

- [x] **API Key 认证开关 `useApiKeyAuth`**（2026-12-22）— 缺省开；开启且无有效 Key 则拦截保存与出站（`api_key_auth_required`）。关闭后隐藏 Key 输入、保留已存 Key、出站不带 Authorization。就绪：Base URL + 模型；认证开启时还须 Key。已有空 Key 的本地预设升级后默认开认证，需关掉开关。见 `[DOC/devNotes/25](25-security-deployment.md)` §15、`[DOC/devNotes/03](03-实现细节.md)` §4。
- [x] **API 配置窗口未保存关闭时「放弃更改」**（2026-12-22）— 关闭/离开前若有未保存改动，可放弃更改并恢复 baseline（含会话草稿预设切回）。
- [x] **API 修改配置名后未及时更新**（2026-12-22）— 改 alias 即时写回 presets 并刷新下拉标题。
- [x] **连接面板保存后留在窗口；独立模式预设下拉可连续切换**（2026-12-22）— 页脚保存成功不关面板；两处预设选择器同步，切换时保留未保存对话参数草稿；仅保存对话参数时提示对话参数已保存。温度步进 `0.01`。见 `[DOC/devNotes/52](52-connection-panel-scope.md)`、`[DOC/devNotes/03](03-实现细节.md)` §1.2.1。
- [ ] **各处提示收进「？」图标** — 字段说明类 hint 统一收入问号 tip，减少 persistent-hint 占位。
- [x] **图标字体本地化**（2026-12-22）— MDI 经 `@mdi/font` 随 Vite 打进 `dist/assets`（woff2），无 CDN；正文字体仍用 Google Fonts，离线回退系统栈（`style.css` `--font-ui` 等）。
- [x] **加高迹录修改窗口高度**（2026-12-22）— FormDialog 通用 `maxWidth`/`height`；迹录编辑弹窗高度 `80vh`（宽度用宿主默认 max-width clamp），textarea/`json` 定高内滚动。
- [x] **迹录修改尝试 JSON 编辑器**（2026-12-22）— FormDialog 通用 `json` 字段 + 宿主 `VanillaJsonEditor`（`vanilla-jsoneditor`）；迹录编辑弹窗改用 tree/text 编辑器。
- [x] **迹录 LLM JSON 解析失败时 `jsonrepair` 一次修复**（2026-12-22）— 插件内 `parseLlmTraceKeeperJson`；全局开关 `repairLlmJson`（默认开）；手动 / sample 仍严格。见 `[DOC/devNotes/30](30-plugin-trace-keeper.md)` §2.2
- [x] **连接面板基础连接 / 参数作用域重整**（2026-08-30）— 基础设定、全局参数、对话参数分开保存；连接入口为双列模态弹窗（窄屏顶部 Tab 切列），两列独立滚动，仅保留页脚统一保存；已移除对话 API Tab，Embedding 归入向量召回；进房按继承/独立打开全局或对话 Tab；`inheritGlobal` 快照保留 `apiConfigId` 与参数；打开面板禁止出站；展示/就绪读 `conversation-chat-effective`；无 panel-live。计划与契约见 [`DOC/devNotes/52`](52-connection-panel-scope.md)。
- [x] **修复连接面板与会话独立主 API 设置互相回滚（GitHub #2）** — `maze` 当前构建已在真实浏览器稳定复现：① 会话关闭“继承全局主 API”后，在连接面板修改参数并“保存设置”，虽提示保存成功，表单仍立即被会话旧覆盖值灌回；选择“忽略”则新值暂时继续作为 panel-live 生效；② 连接面板存在新值时，打开或修改“本对话设置 → API”，连接面板会回滚到会话旧值。**已确认根因**：`documentPayload()` 先用 `syncFormToActivePreset()` 改写 `conn.presets`；`useConvBindings()` 对 presets 的 deep watch 随即重算会话 effective，触发 `ChatConversationView` hydration；hydration 在 PUT 返回前调用 `discardPanelChangesToBaseline()`，用旧 server baseline 恢复 presets/表单。PUT 虽已把新值写盘，随后 `captureServerPanelBaseline()` 捕获的却是被回滚的旧内存值，形成“磁盘新值、内存旧值”。**完成（2026-08-29）**：保存期间阻止旧会话快照回灌，成功响应后再捕获已提交状态为 baseline；新增真实 store + deep watcher + 延迟 PUT 回归测试并纳入标准 Web 测试。浏览器复测保存 `16000 → 15999` 后界面与磁盘均保持新值，对话覆盖仍仅含 `apiConfigId`，随后已恢复测试值为 `16000`。

## P1

- [ ] **检查更新（按需 `v*` tag，不自动更新）** — 本地 build 注入 `commitSha` + 若 HEAD 命中 tag 则 `versionTag`；后端拉取远程最新 `v*` tag（不扫 main 全部提交；无 GitHub Release）；与本地对比给出可更新/已最新/无标记；检查间隔可设 **1 / 3 / 7 天**（实例级缓存节流；手动「立即检查」可强制刷新）；UI 仅提示 + 链到该 tag，**不**自动 pull/升级。远端默认本仓 `main` 上的 `v*` tag，`config` 可覆盖 repo。
- [ ] **ST 聊天记录群聊多 bot 导入** — 当前 ST JSONL 导入全部 segment 绑定 `characterIds[0]`；需按 ST `name` 与会话 `characterIds`/`displayNames` 映射各 bot 为 speaker（单 bot 行为不变）。见 `[DOC/devNotes/37](37-st-import-settings-tab.md)`
- [ ] 角色卡扩展规划：json格式以xml结构插入提示词，宿主提供接口，插件可改申请字段。
- [ ] **召回不存在的 turnId 索引时数据对齐** — 当召回一个不存在的 turnId 的索引时，进行数据对齐。
- [x] **远期记忆重建分批写入**（2026-12-23）— 按全局 `turnsPerFile` 分窗，窗口切在主路径加全部分支的有效行上；窗内仍按远程 32 / 内置 16 请求 embedding。内存只保留当前窗向量。第一窗成功后在旧表旁建新表并建索引，后续窗 `mergeInsert` 追加（不用 `add`）。全部窗口成功后再用新表替换旧表；中途失败丢掉未完成新表，旧索引继续可用。无有效行不建新表；成功的空重建仍删旧表。最后仍 `optimize`，`targetRowsPerFragment` 用全局 `turnsPerFile`。见 `[DOC/devNotes/53](53-memory-rebuild-batch-write.md)`

## P2

- [ ] **作者注分层** `[DOC/devNotes/28](28-authors-note-layers.md)` — Phase 2 角色 AN + `{{charAuthorsNote}}`（Phase 1 全局 default ✅）
- [ ] **角色卡内嵌世界书** `[DOC/devNotes/27](27-embedded-character-book.md)` — Phase 1 组装（constant + keyword、`position`、叠加内嵌优先）；Phase 2 角色库查看 / 编辑 UI
- [ ] **视觉小说模式** — 对话页 VN 式呈现（立绘/场景布局、按句推进等）；待定案与专题文档
- [ ] **地下城迷宫插件** — 5e 简易战斗、Canvas、**branchPath 隔离 state**、**战斗中 composer hold**、**进迷宫读迹录六维 / 战后 LLM 写回 TK**、catalog + HTML 编辑器、**`importBundle` + catalog-manifest**、叙事写入主对话的**插件区块**。见 `[DOC/devNotes/50](50-plugin-dungeon-maze-vision.md)` §3.4.5 · §3.5.1 · §3.7
- [ ] **宿主 `host.assets.importBundle`** — zip → 临时目录完整解压/校验 → 整体替换 `assets/{bundleId}/` + **`onBundleImported`**；配套 `user-assets` 子路径 GET。见 `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §8.8
- [ ] **宿主对话流插件区块** — 通用第三类区块（非 user / assistant）；用于展示插件产出，默认不进 prompt。见 `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §5.7
- [ ] **Agent Runtime（节点图后续）** — 宿主 generic；业务节点在插件。见 `[DOC/devNotes/53](53-agent-runtime-and-node-graph.md)` §17.7 / §17.12；分支 `agent`
  - [x] **阶段 1–2** — agent loop、tools 注册/dispatch、核心检索 tools、会话 Agent 开关、读→正文→写相位、审计
  - [x] **§17 定案 + G0 / G2 / G2b–G2d** — 图为编排真相源；Vue Flow 画布；调色板三分区；start/prose/end；branch 编辑落盘
  - [x] **G5** — branch then/else 求值 + `kind:node` → `runNode` 图游标运行时
  - [x] **G6** — fork/join 完整并行子 agent loop；扇出工具轨迹进 Agent 审计（`armId`）
  - [x] **G3** — `templates[]` + `kind:composite`；下钻第二 Vue Flow；样例导入；运行时展开子图
  - [x] **G1** — 独立 `agent-graph.json`（`root.nodes`）；`agent-settings.json` 仅 `agentMode`；零兼容旧 steps 袋
  - [x] **GraphDocument 导出/导入** — 设置页 JSON 导出信封 + 导入整图替换（含 templates）；导入/重置丢弃下钻态
  - [x] **会话图覆盖** — `conversation.index.agentGraph` 整图覆盖；出站 `loadEffectiveAgentGraph`；会话设置复制/编辑/恢复
  - [x] **全局模式总闸强制** — 全局 `agentMode=off` 时会话无法强开；出站 `loadEffectiveAgentMode(…, userId)`
  - [x] **会话 Agent Tab + 用语** — 本对话设置独立 Agent Tab；「编排图」→「流水线」；全局导航显示→Agent→对话历史
  - [~] **§16.9 双列列表** — 已实现但 **不再作为长期中心**（由画布替换）
  - [ ] **G4 收束** — 统一图游标为出站唯一路径；可选 HTTP 试跑 / 去掉线性 runtime 双路径
  - [ ] **控制原语** — 循环（loop）节点
  - [x] **fork 臂内嵌套** — 臂为子图（branch / 嵌套 fork·join）；写路径仍在 join→prose 后再 branch（2026-12-09）
  - [x] **审计加固** — fork 禁 write / 臂静默 SSE+armId；live-state 锁；patch Pointer 防污染；设置写队列与 `graphInvalid`；会话图编辑/复制硬化（2026-12-09 · `1e2dc76`）
  - [x] **`dff8aad` 跟进** — tool settle 硬上限 + AbortSignal；live-state 超时回滚/`rollback_failed`；PUT 图+mode 双写回滚；store 失败保留 errorText（2026-12-10）
  - [ ] **插件侧（非宿主 G 切片）** — 字段级 patch、大纲/润色等 `nodeTypes`；设置页上游试跑（后置）

> ST 导入 Tab / 世界书 / 聊天记录 / M3 回归已关闭，见下方 **§文档**（2026-06～07 · `[DOC/devNotes/37](37-st-import-settings-tab.md)`）。

## P3

- [ ] **移动端兼容性修复（iOS）** — `DOC/devNotes/33` §6（iOS 软键盘空白 · 2026-06-25 友测 · 2026-07 降 P3）：~~窄屏 grid/rail overlay~~（已落地）。**待做**：
  - **现象**：iOS Safari 对话页 — ① 键盘未弹出时 `app-footer`（Arousal Pub）下方仍有大块黑区（至浏览器底栏）；② 键盘弹出后 composer 与键盘之间空白，常夹 Safari 自动填充条
  - **根因（分析）**：`.v-application__wrap` 死锁 `100dvh` + Vuetify `app` 顶/底栏相对 **layout viewport**，未跟踪 **visual viewport**；对话页双层底栏（`.chat-footer` + `v-footer.app-footer`）；`index.html` viewport 无 `interactive-widget`；无 `visualViewport` JS；`safe-area` 仅 composer 有、`app-footer` 无
  - **约束**：**不可隐藏** `app-footer`（插件入口依赖页脚）；方案须在保留双层底栏前提下适配
  - **候选方向**：① viewport `interactive-widget=resizes-content` 试验；② `visualViewport` → CSS 变量替换死 `100dvh`；③ 顶栏/页脚/composer 统一 `safe-area-inset`；④ 验收矩阵：iOS Safari × 键盘开/关 × 地址栏显/隐
- [x] **远期记忆 Lance 分片写入**（2026-12-23）— 已升级 `@lancedb/lancedb@0.42.1`。对话分片封存与全量重建后对本地 `turn_memory` 调用 `optimize`，`targetRowsPerFragment` 为分片轮数。本地表用 `optimize`，`compactAsync` 只用于远程表。见 `DOC/devNotes/03` §14.5.2
- [ ] **【待讨论】插件后台任务与对话并发** — 例：Historian（`plot-summary`）自动摘要在落盘 idle 后启动，但 `pluginHold` **会挡住 composer 发新消息**；插件在浏览器内跑、无服务端 job 队列；同会话 chunk **无** per-conversation 读写锁（`prepare-context` 读 turn vs `/api/chat` 落盘）。待议：是否允许摘要与聊天并行、是否弱化/取消 hold、是否引入服务端任务队列或 `runScope({ writeLock: false })` + 会话级锁；见 `DOC/devNotes/09` §5.1 · `DOC/devNotes/10` · `plugins/plot-summary/src/lifecycle.ts`
- [ ] ST 宏扩展备忘 `[DOC/devNotes/14](14-st-macros-porting.md)`；Embedding MRL / Reranker / Qwen instruct（低优先级）
- [ ] **沙箱 Phase C（可选）** — 包内自维护 API（`[DOC/devNotes/38](38-plugin-sandbox-and-host-evolution.md)` A3 · 已归档延后项）
- [ ] **CI 宿主门禁（可选）** — GitHub Actions 接 `check:host-no-plugin-ids` · `verify-host-build-without-bundled`（`[DOC/devNotes/42](42-host-generic-audit-checklist.md)`）
- [ ] **NC-F2 通知中心 Server → Web 推送（可选）** — 延后；无对应 Server 推送场景（`[DOC/devNotes/40](40-notification-center.md)` §Phase 2）

## 文档

- [x] **Hybrid FTS：ICU + Lindera**（2026-08-16 · **已归档**）：Lance `0.37.1`（归档时；当前 `0.42.1`）；`lindera` 多词典 zip + 本地 SHA 导入；`icu` 零词典；M7 资产独立分词；M6 对照后**不废弃** `zh-jieba` — 见 `[DOC/devNotes/51](51-hybrid-fts-icu-lindera.md)` · 本文 §已归档
- [x] **内置 Embedding M1 核心**（2026-08-11 · `transform`）：固定 Xenova multilingual MiniLM / q8 / CPU / 384d；单条与批量 Provider 分流；memory / lorebook / knowledge profile 门禁；模型准备、测试与重建提示；Windows 本地缓存离线推理实测通过。下载 SSE、取消与平台性能矩阵留在 `DOC/devNotes/48` M1.1 / M2。
- [x] **Graphify 图谱优化全项**（2026-08-05 · 分支 `Graphify`）：server Import Cycles **20 → 0** / SR1–SR2 / GF1 · web 七巨型 Vue + composable · plugins `tKey` / `isAutoSummarizeEnabled`；`feature-binding-types` 清零残留 type 环 — 见 `[DOC/devNotes/47](47-graphify-optimization-backlog.md)` · 本文 §已归档
- [x] Historian 摘要起始轮 toggle 取消（2026-06-12）：`range-picker` 再次点击同一 `turn-block-head` 起始按钮清除 `rangeStartTurn`
- [x] 对话页正则批量 apply UI（2026-06-12）：`ConversationRegexApplyPanel` · 对话设置 Tab「正则批量」· `POST .../regex/apply` dry-run / apply
- [x] Web / Server 提示词预设 normalize 完全对齐（2026-06-13）：共用 `shared/prompt-preset-normalize.ts` + `server/src/prompt-preset-normalize.test.ts` 矩阵单测
- [x] 组装预览绑定块 inject 占位（2026-06-13）：`bindingPlaceholderMode` · 提示词库 `assemble-preview` 绑定槽一律 `<inject slot="…" />`
- [x] 会话消息 UI 懒加载 + virtua 虚拟列表（2026-06-14～17）：`DOC/devNotes/15` · `ChatMessageList` · 思维链 `<details>` sticky
- [x] 库编辑器失焦保存与 PUT/PATCH 去重（2026-06-17）：提示词 / 世界书 / Embedding / 对话 API·插件 schema 文本字段；见 `DOC/devNotes/03` §15.10、`DOC/devNotes/25` §8.1
- [x] 对话页顶栏 UI（2026-06-17）：`chat-header` pill 层级、effective 预设/模型、绑定提示词与世界书菜单、设置入口；见 `DOC/devNotes/03` §11.2
- [x] 对话设置上下文 Tab 命中测试（2026-06-18）：`POST .../context/recall-test` · `ConversationRecallTestDialog` · 全库 Memory hybrid + 资料库；不排除近期 N 轮
- [x] 命中测试含知识库（2026-07-17）：同 scanCorpus；`knowledge` 列；TopK 覆盖会话设置
- [x] 全局插件 settings 缓存与订阅（2026-06-18 · `a7ca4ea`）：`plugin-user-settings` Pinia store · `getUserSettingsSnapshot` / `onUserSettingsChanged` · trace-keeper 验收；见 `DOC/devNotes/32`
- [x] 对话分支创建定案（2026-06-18）：**空分支 + 从下一轮继续** · chunk 命名 · 顶栏分支树 UI · API 草案 — 见 `DOC/devNotes/23` §1.4–§1.5、§5.3、§6.4–§6.5
- [x] 对话分支第三轮审计关闭（2026-06-18）：`branchForkTurnIds`、深树 `GET /branches` 批量构建、`rollbackDeleteBranchRegistry` — 见 `DOC/devNotes/23` §9.3
- [x] 落盘 persist 同步 `turnId`（2026-06-23 · `15c7900`）：修复新助手落盘后「从此处分支」禁用直至刷新 — `ChatPersistResult.turnId` · `applyPersistTurnPlugins` · 见 `DOC/devNotes/23` §6.4、`DOC/devNotes/03` §6.8
- [x] 分支树轮次副标题 from/to/total（2026-06-23 · `15c7900`）：`ChatBranchPanel` · `branchTurnRangeParts` · i18n `turnRange` / `turnRangeMain` · 见 `DOC/devNotes/23` §6.4
- [x] 会话级 Composer 输入历史（置顶/最近 · 可配置上限）（2026-06-25 · `ccff961`）：`composer-input-history-storage` · `ChatComposerInputHistoryMenu` · 点发送写入 · 与 turns 分离
- [x] 向量召回设置独立 Tab 与信息架构对齐（2026-06-25 · `d276720`）：全局/对话 `vectorRecall` Tab · Tab 顺序「对话历史 → 资料库 → 向量召回」· 向量召回内分块（远期记忆 / 资料库 / API）· 对话「对话历史」Tab 与全局对齐 · `vuetify-overrides` 统一 switch 标签样式 — 见 `DOC/devNotes/03` §9.6
- [x] 指导生成 · 指导修改（2026-07-01）：`guidance-generate` `mode: 'revise'` · `assistant-turn-footer` · `reviseSystemPrefix` 设置项 · `DOC/devNotes/09` §7.1、`DOC/devNotes/18` §3.3
- [x] Web 首屏 bundle 体积优化（2026-07-01 · **已验收关闭**）：入口 JS ~1.55 MB → `index` ~190 KB（gzip ~59 KB）；`manualChunks`（vuetify / virtua / vue-i18n / vue-vendor / marked）· 路由与模态懒加载 · i18n 分 locale · `npm run build:analyze`。**不追** `@mdi/font` → `@mdi/js`（woff2 ~403 KB 保留）
- [x] **JSON 编辑器 chunk 低于 500 kB**（2026-12-22）— Vite 8 改用 `rolldownOptions.output.codeSplitting`，异步拆 `vanilla-jsoneditor` / `codemirror` / `jsoneditor-deps`；`@marijn/find-cluster-break` 归入 codemirror，避免与 Vue 包装块循环引用。见 `[DOC/devNotes/03](03-实现细节.md)` §9.7
- [x] 群聊设计定案（2026-07-01）：`DOC/devNotes/35-group-chat.md` — segment 模型、`/@`、裸 `@` 关闭、`[NEXT@Name]`、G0–G4 里程碑
- [x] Composer Slash S0–S4（2026-07-01 / S3 2026-07-20 · **已归档**）：`submitComposer`、`/goto`、`/@`、插件 `registerComposerSlashCommand`、补全浮层 — 见 `[DOC/devNotes/36](36-composer-slash.md)` · 本文 **§已归档**
- [x] 架构/接口变更时同步 `DOC/devNotes/01`–`03`（2026-07-02）：预设编辑/全局分离、`chat.index` 写锁与列表统计、群聊成员头像 — 见 `DOC/devNotes/03` §1.2、§7.1、§15.10 · `DOC/devNotes/35` §2.2
- [x] 群聊选人模型修订定案（2026-07-02）：`speakerMode` 三选一、掷骰竞标、额度与不连说、`next@` hint 失败仅手动 — 见 `DOC/devNotes/35` §2.6–§3、§8
- [x] 群聊 G3/G4 实现 + audit 按 segment 落盘（2026-07-03）：`groupChatTurnState` · 掷骰 roster · `ChatTurnPromptDialog` 群聊 Tab · `(turnId, segmentIndex)` 去重 — 见 `DOC/devNotes/24` §3.2–§3.4、`DOC/devNotes/35` §7
- [x] 群聊 G3/G4 审计修复（2026-07-03）：regen 截断重建 `groupChatTurnState` · Continue 额度前后端对齐 · shared `group-chat-settings` — commit `2189d2a`
- [x] 群聊代码模块化 + `sync-all-shared`（2026-07-03）：`server/src/group-chat/*` · G2 死代码清理 · `patchRegenSegments` — commit `97937ed` · 见 `DOC/devNotes/35` §7.1
- [x] **远期记忆批量索引进度条**（2026-07-04 · `8fffdd0`）：`reindexConversationMemory` 分阶段 `onProgress`（planning / collecting_turns / embedding_turns / writing_turns / embedding_lorebooks / finalizing）· `embedTextsInBatches` 批次回调 · SSE `memory/rebuild?stream=1` · `useMemoryRebuild` + 对话页/设置页进度条与 stage 文案
- [x] **远期记忆尾段 buffer 文档同步**（2026-07-04）：`DOC/devNotes/23` §4.4 / §5.1 · `DOC/devNotes/03` §14.5.1 / §14.7；运行时 buffer 已于 `c3a3c4f` 移除
- [x] **角色库 userCardList 全链路**（2026-07-04）：Index/API · 角色库 UI · 新建会话 picker 默认 · 单测 — 见 `DOC/devNotes/03` §12.2–§12.5
- [x] **远期记忆尾段 buffer 死代码清理**（2026-07-04 · `40407e6`）：删除 `memory-tail-buffer.ts` · `sealChunkMemorySegment` / 增量 upsert 迁入 `memory-index.ts` — 见 `DOC/devNotes/23` §4.4 · §5.1
- [x] **Sandbox + 宿主去特化归档**（2026-07-08）：`[DOC/devNotes/04](04-TODO.md)` §已归档 · `[DOC/devNotes/38](38-plugin-sandbox-and-host-evolution.md)` · `[DOC/devNotes/42](42-host-generic-audit-checklist.md)` · `[DOC/devNotes/43](43-plugin-api-binding-audit-checklist.md)`
- [x] **ST 导入 Tab 全链路**（2026-06～07）：设置页「导入」· ST 世界书 / 聊天记录 / 预设跳转 · M3 回归 — 见 `[DOC/devNotes/37](37-st-import-settings-tab.md)`
- [x] **迹录 segment 级 TK-O1 + 主线闭环**（2026-07-08）：多 segment transcript / resolveLiveTraceStates / Separate 目标 segment 剥块 — 见 `[DOC/devNotes/30](30-plugin-trace-keeper.md)` §10 · `[DOC/devNotes/35](35-group-chat.md)` §6 · `[DOC/devNotes/44](44-turn-segment-only-storage.md)`
- [x] **迹录 TK-F + UI/pinned 收尾**（2026-07-08）：outgoing/memory 多 segment 单测 · 侧栏 segment E2E · 槽位迁 `assistant-turn` · 同会话新回复 live tail 取消 pinned（`50725a0`）— 见 `[DOC/devNotes/30](30-plugin-trace-keeper.md)` §4.3 · §6.2
- [x] **兼容/过渡代码大清理**（2026-07-08 · 未提交）：`.cursor/rules/no-compatibility-code.mdc` · 预设 granular 槽 · TK-D · audit/密钥/FTS/宏/ Historian 后缀等；审计清单 `[.tmp/compatibility-code-audit.md](../../.tmp/compatibility-code-audit.md)` · 同步 `DOC/devNotes/03` §6/§13/§14/§15 · `DOC/devNotes/25` §15.2 · `DOC/devNotes/29` · `DOC/devNotes/12` §4.2
- [x] **通知中心 NC0–NC-F1 + NC-F3 + NC-V**（2026-07-09）：`v-snackbar-queue` · `coreNotify` / `host.ui.notify` · bell · 桌面通知 · 宿主 6 处 snackbar 迁移 · plot-summary parse 边界通知 — 见 `[DOC/devNotes/40](40-notification-center.md)` · 验收 `[DOC/devNotes/45](45-notification-center-core-migration.md)` §6.10 · **延后** NC-F2 Server 推送
- [x] **用户文件库 M3 对话背景/BGM**（2026-07-15）：`backgroundImageFileId` / `bgmFileId` · PATCH 校验 kind · 对话设置选择器 · 对话页背景+循环音频 — 见 `[DOC/devNotes/20](20-user-file-library.md)` · `DOC/devNotes/03` §17.5
- [x] **用户文件库 M5 引用检查+批量导入+视频预览+指定 id 重建**（2026-07-15）：`GET …/references` · `DELETE ?force=1` · `POST fileId` 空闲重建 · FilesView — 见 `[DOC/devNotes/20](20-user-file-library.md)` §4.4 · `DOC/devNotes/03` §17.6
- [x] **独立文档 RAG M4**（2026-07-17）：知识库集合 · 切片 · Lance `doc_chunks` · `boundKnowledge` · 预算槽 `knowledge` · UI — 见 `[DOC/devNotes/46](46-document-rag.md)` · `DOC/devNotes/03` §17.7
- [x] **导入 Markdown（**`.md`**）**（2026-07-17）：资产库批量上传识别 `kind=document` · RAG 抽取保守剥离闭合 YAML/TOML front matter（原文落盘不变）— 见 `[DOC/devNotes/46](46-document-rag.md)` §4
- [x] **指导发送 · 润色**（2026-07-23）：美化用户输入 · `transcript.tail` 固定轮历史 · `polishHistoryTurns` / `polishSystemPrefix` — 见 `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §7.1
- [x] **指导润色 · 原文/润色后分离**（2026-07-24）：`userText` + `polishedText` + `polishSource`；润色不覆盖原文；发送仅出站润色后 — 见 `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §7.1
- [x] **Historian · 新建 MEMO 落组**（2026-07-24）：`summaryGroupPlacement` `first`|`last`（默认 `last`，会话继承全局）— 见 `[DOC/devNotes/12](12-plugin-plot-summary.md)` §1–§2
- [x] **群聊浮动头像组**（2026-07-24）：锚定 `chat-header`；Mic 角标只读；展开静音 + Chat Bubble（一次 `/@` 一人）— 见 `[DOC/devNotes/35](35-group-chat.md)` §2.8
- [x] **插件设置导出 / 导入**（2026-07-24）：全局 settings + `enabled`；`GET/POST …/settings/export|import`；标题栏导入/导出 — 见 `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §4
- [x] **lorebook / prompt 当前名宽度**（2026-07-24）：`.preset-bar__current-name` 12rem + tooltip 完整名
- [x] **创建分支时选择 swipe 分叉点**（2026-07-27）：多 swipe 对话框可选 → `forkMessageId`；读路径 overlay active；见 `[DOC/devNotes/23](23-conversation-branches.md)` §1.4

## 已归档（原 P0 / 实现清单 · 勿再在本文件维护细项）


| 项                                                                                                                          | 完成                     | 归档去向                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hybrid FTS：ICU + Lindera**（`icu` · `lindera` 多词典 zip · 本地 SHA 导入 · M7 资产独立分词 · M6 对照不废弃 `zh-jieba`）                    | 2026-08-16             | `[DOC/devNotes/51](51-hybrid-fts-icu-lindera.md)` · `[DOC/devNotes/03](03-实现细节.md)` §14.4.3 · 手册 `B-07`                                                                                         |
| **角色库用户卡标记（**`userCardList`**）**                                                                                           | 2026-07-04             | `[DOC/devNotes/03](03-实现细节.md)` §12.2–§12.5 · `server/test/character-user-card-list.test.ts`                                                                                                       |
| **群聊 G0–G5**（segment · `speakerMode` · `/@` · Continue · 宏 · audit）                                                        | 2026-07-03             | `[DOC/devNotes/35](35-group-chat.md)` · `[DOC/devNotes/03](03-实现细节.md)` §6.8 · `[DOC/devNotes/24](24-regex-and-session-audit.md)` §3                                                                                 |
| **对话分支（消息树）** S1–S5 + 验收 + 三轮审计                                                                                            | 2026-06-18             | `[DOC/devNotes/23](23-conversation-branches.md)` 全文 · §9 审计                                                                                                                                        |
| **新落盘助手回复下分支图标禁用**                                                                                                         | 2026-06-23 · `15c7900` | `[DOC/devNotes/23](23-conversation-branches.md)` §6.4 persist `turnId`                                                                                                                             |
| **分支树轮次副标题**（fork / 末轮 / 独有轮数）                                                                                             | 2026-06-23 · `15c7900` | `[DOC/devNotes/23](23-conversation-branches.md)` §6.4 · `branch-tree-utils.ts`                                                                                                                     |
| **向量召回设置独立 Tab**                                                                                                           | 2026-06-25 · `d276720` | `[DOC/devNotes/03](03-实现细节.md)` §9.6 · `SettingsView` / `ConversationContextSettings`                                                                                                              |
| **远期记忆重建 SSE 进度条**                                                                                                         | 2026-07-04 · `8fffdd0` | `[DOC/devNotes/03](03-实现细节.md)` §14.5.1 · `memory-reindex-sse.ts` · `useMemoryRebuild.ts`                                                                                                          |
| **DOC/devNotes/39 二次 LLM 上下文 + 拼 prompt**（Historian + trace-keeper Separate · `completeWithContext`）                                | 2026-07-07             | `[DOC/devNotes/39](39-plugin-context-and-prompt-assembly.md)` §6 · `sandbox` 分支 commit `de8e1f7` / `3847d0f`                                                                                       |
| **Sandbox Phase A+B**（注入描述符 · Worker 沙箱 · DOC/devNotes/43 交叉项）                                                                      | 2026-07-08             | `[DOC/devNotes/38](38-plugin-sandbox-and-host-evolution.md)` · `[DOC/devNotes/43](43-plugin-api-binding-audit-checklist.md)` · **延后**：包内自维护 API（A3）                                                         |
| **宿主去特化 Phase 0–3**（`check:host-no-plugin-ids` · serverActions · schema 壳）                                                 | 2026-07-07             | `[DOC/devNotes/41](41-plugin-host-generic-principles.md)` · `[DOC/devNotes/42](42-host-generic-audit-checklist.md)` · **可选**：GitHub Actions 接入门禁                                                            |
| **迹录 segment 级（TK0–TK-F）**                                                                                                 | 2026-07-08             | `[DOC/devNotes/30](30-plugin-trace-keeper.md)` §10 · `[DOC/devNotes/44](44-turn-segment-only-storage.md)` · `[DOC/devNotes/35](35-group-chat.md)` §6 · `430849b` / `9065626` / `50725a0`                             |
| **通知中心（NC0–NC-F1 + NC-F3 + NC-V）**                                                                                         | 2026-07-09             | `[DOC/devNotes/40](40-notification-center.md)` · 迁移验收 `[DOC/devNotes/45](45-notification-center-core-migration.md)` §6.10 · **延后** NC-F2 Server 推送                                                          |
| **用户文件库 M1–M5 + 独立文档 RAG + Markdown 导入**（`files/` · 角色/对话绑定 · 引用检查/强删 · 知识库切片召回 · IVF_PQ ANN · front matter 剥离）            | 2026-07-17             | `[DOC/devNotes/20](20-user-file-library.md)` · `[DOC/devNotes/46](46-document-rag.md)` · `[DOC/devNotes/03](03-实现细节.md)` §17 · §14.4.2                                                                               |
| **Composer Slash S0–S4**（`submitComposer` · `/goto` · `/@` · 插件 `registerComposerSlashCommand` · 补全浮层 · Historian `/plot`） | 2026-07-20 · `fd80c7f` | `[DOC/devNotes/36](36-composer-slash.md)` · `[DOC/devNotes/35](35-group-chat.md)` §2.3 · `[DOC/devNotes/03](03-实现细节.md)` §11.5 · `[DOC/devNotes/12](12-plugin-plot-summary.md)` · `[DOC/devNotes/18](18-plugin-host-developer-api.md)` |
| **世界书条目插入位置（角色前/后）**（`before_char`/`after_char` · `boundWorldBefore`/`After` · 缺槽补齐）                                       | 2026-07-22             | `[DOC/devNotes/27](27-embedded-character-book.md)` §4.3 · `[DOC/devNotes/03](03-实现细节.md)` §15.9 · `prompt-preset-normalize` / lore assemble                                                                 |
| **提示词 / 世界书多选批量复制·移动**（跨预设 / 跨书 · 跳过 bindingSlot）                                                                          | 2026-07-22             | `[DOC/devNotes/03](03-实现细节.md)` §13.4 · §15.11 · `entry-batch-transfer.ts` · `EntryBatchTargetDialog`                                                                                              |
| **群聊 bot 成员色**（`members[].color` · picker · 头像边框/气泡）                                                                       | 2026-07-22             | `[DOC/devNotes/35](35-group-chat.md)` §2.2 · `[DOC/devNotes/03](03-实现细节.md)` 群聊 segment · `ensureMemberColors` · `ChatGroupChatDialog` / `ChatTurnAssistant`                                                |
| **新建多人对话默认群聊**（`initialMultiBotGroupChatSettings`）                                                                         | 2026-07-22             | `[DOC/devNotes/35](35-group-chat.md)` · `[DOC/devNotes/03](03-实现细节.md)` §11.6                                                                                                                               |
| **首轮审计 ordinal / turnId**（落盘回写 · `messagesLoading` 禁发 · 按 turnId 回退）                                                       | 2026-07-22             | `[DOC/devNotes/03](03-实现细节.md)` · `use-chat-outbound` / `useChatSession` / `ChatConversationView`                                                                                                  |
| **远期记忆增量漏 FTS 戳记误报重建**（增量写 `memoryHybridFtsProfile` · 空戳记启发式）                                                              | 2026-07-22             | `[DOC/devNotes/03](03-实现细节.md)` §11.5 · `memory-index.ts` · `shouldOfferMemoryRebuild`                                                                                                             |
| **流式首段 speaker 早下发**（组装后 SSE/`X-Speaker-Character-Id` · `patchPendingSpeakerCharacterId`）                                  | 2026-07-22             | `[DOC/devNotes/35](35-group-chat.md)` · `[DOC/devNotes/03](03-实现细节.md)` §6.8 · `sse-assistant.ts` / `chat-api.ts`                                                                                           |
| **流式上游失败改 SSE** `arousal.error`（早开流后 HTTP 仍 2xx · 客户端须解析事件）                                                                | 2026-07-22             | `[DOC/devNotes/35](35-group-chat.md)` §2.2 · `[DOC/devNotes/03](03-实现细节.md)` §6.8                                                                                                                           |
| **创建分支时选择 swipe 分叉点**（对话框多 swipe · `forkMessageId` · 读路径 overlay）                                                              | 2026-07-27             | `[DOC/devNotes/23](23-conversation-branches.md)` §1.4 · `ChatBranchLabelDialog` · `applyForkReceiveOverlay` · `conversation-branches-fork-message.test.ts`                                                      |
| **缺槽 After → Character 末尾**（种子 / normalize 对齐 · `DEFAULT_WORLD` 仅 Before）                                                  | 2026-07-22             | `[DOC/devNotes/27](27-embedded-character-book.md)` §4.3 · `[DOC/devNotes/03](03-实现细节.md)` §15.9 · `prompt-preset-normalize` / `prompts-default-seed`                                                        |
| **掷骰去掉死参数** `eligibleIds`（资格由 `resolveDiceSkipReason` · 审计仍含全员）                                                            | 2026-07-22             | `group-chat/pick.ts` · `resolve.ts`                                                                                                                                                       |
| **RAG 参数面板 + 备份示例脚本**（知识库 Settings/`ConversationContextSettings` 文档对齐 · `scripts/ops/backup.example.`*）                    | 2026-07-23             | `[DOC/devNotes/03](03-实现细节.md)` §8.7 · §9.6 · `[DOC/devNotes/46](46-document-rag.md)` · `data/README.md` · `scripts/ops/`                                                                                   |
| **指导发送 · 润色**（美化用户输入 · `transcript.tail` · `polishHistoryTurns`）                                                           | 2026-07-23             | `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §7.1 · `plugins/guidance-generate`                                                                                                  |
| **指导润色 · 原文/润色后分离**（`polishedText` · `polishSource` · 按钮门控）                                                                | 2026-07-24             | `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §7.1 · `plugins/guidance-generate`                                                                                                  |
| **Historian · 新建 MEMO 落组**（`summaryGroupPlacement` first                                                                   | last）                  | 2026-07-24                                                                                                                                                                                |
| **群聊浮动头像组**（header 锚点 · Mic 只读 · 一次 `/@` 一人）                                                                               | 2026-07-24             | `[DOC/devNotes/35](35-group-chat.md)` §2.8 · `ChatComposerGroupRoster`                                                                                                                             |
| **插件设置导出 / 导入**（全局 settings + `enabled` · 专用 API · 标题栏按钮）                                                                  | 2026-07-24             | `[DOC/devNotes/09](09-plugin-system-and-guidance-generate.md)` §4 · `settings-portability.ts` · `PluginSettingsPanel`                                                                              |
| **Graphify 图谱优化全项**（server Import Cycles 20→0 · `index` 路由拆分 · web 巨型 Vue · plugins `tKey` / autoSummarize）                      | 2026-08-05 · `Graphify` | `[DOC/devNotes/47](47-graphify-optimization-backlog.md)` · `.graphifyignore` · `chat-group-turn-ops` / `feature-binding-types` / `src/routes/*`                                                    |
| **Graphify 重建 + chat.index CL1–CL9**（`chat-list-store` · plugins 三环打断 · 旧 `server/graphify-out/` 清理；二次审计：缺基数绝对值 / `mergeEnrichedChatListEntry`） | 2026-08-17 | `[DOC/devNotes/52](52-graphify-rebuild-and-chat-list-optimization.md)` §6.5–§6.6 · `[DOC/devNotes/47](47-graphify-optimization-backlog.md)` 路径表 · `chat-list-file-lock` |
| **二次 LLM dryRun 超限仍可预览**（`assembleResultAfterPreflight`：dryRun 返回 messages + `preflight.ok=false`） | 2026-08-17 | `[DOC/devNotes/39](39-plugin-context-and-prompt-assembly.md)` §3 D8 · `[DOC/devNotes/12](12-plugin-plot-summary.md)` §4.1 · `plugin-assemble-prompt.ts` |
