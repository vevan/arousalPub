# 文档索引

> **2026-06-10 整理**：已删除完成态专项文档（i18n 迁移、API Key 定案、性能审计全文），内容并入 `DOC/devNotes/25`、`DOC/devNotes/03` §14、`DOC/devNotes/README`。  
> **权威顺序**：代码 > `DOC/devNotes/03` > 专题 > `DOC/devNotes/04`（待办）。

## 快速入口

| 读者 | 先读 |
|------|------|
| 新 Agent / 接手 | [`06-工作交接.md`](06-工作交接.md) → [`03-实现细节.md`](03-实现细节.md) |
| 部署 / 安全 | [`25-security-deployment.md`](25-security-deployment.md)、[`17-admin-console.md`](17-admin-console.md)、[`data/README.md`](../../data/README.md) / [`README.zh.md`](../../data/README.zh.md) |
| 插件开发 | [`41`](41-plugin-host-generic-principles.md)（**宿主强制 · 零字节特化**）→ [`42`](42-host-generic-audit-checklist.md)（✅）→ [`09`](09-plugin-system-and-guidance-generate.md) → [`18`](18-plugin-host-developer-api.md) → [`39`](39-plugin-context-and-prompt-assembly.md)（✅）→ [`38`](38-plugin-sandbox-and-host-evolution.md)（✅ Phase A+B）→ [`43`](43-plugin-api-binding-audit-checklist.md)（✅ 已归档）→ [`10`](10-plugin-conversation-host.md) |
| Historian | [`12-plugin-plot-summary.md`](12-plugin-plot-summary.md) · 二次 LLM 演进 [`39`](39-plugin-context-and-prompt-assembly.md) |
| 迹录（Trace Keeper） | [`30-plugin-trace-keeper.md`](30-plugin-trace-keeper.md) |
| 主布局 / 插件 Rail | [`31-main-layout-plugin-rails.md`](31-main-layout-plugin-rails.md) |
| 全局插件 settings 缓存 | [`32-plugin-user-settings-cache.md`](32-plugin-user-settings-cache.md)（**✅ 已实现** · `a7ca4ea`） |
| 移动端兼容性 | [`33-mobile-compatibility.md`](33-mobile-compatibility.md)（**Phase 1 布局已落地**） |
| 待办 | [`04-TODO.md`](04-TODO.md) |
| 连接面板作用域重整 | [`52-connection-panel-scope.md`](52-connection-panel-scope.md)（**✅ P0 已实现**） |
| Agent Runtime / 节点图 | [`53-agent-runtime-and-node-graph.md`](53-agent-runtime-and-node-graph.md)（**G0–G3/G5/G6 + 会话覆盖 + 臂嵌套 + 导出/导入已落地** · 下一刀 loop→G4 · §17.12） |
| 通知中心 | [`40-notification-center.md`](40-notification-center.md)（**✅ 已完成** · NC0–NC-F1 + NC-F3）· 迁移验收 [`45`](45-notification-center-core-migration.md) §6.10 |

## 核心（01–08）

| 文档 | 内容 |
|------|------|
| [`01-架构设计.md`](01-架构设计.md) | 定位、数据单写者、Syncthing、§9 部署 |
| [`02-需求说明.md`](02-需求说明.md) | 产品需求摘要 |
| [`03-实现细节.md`](03-实现细节.md) | **主实现文档**：存储、API、§14 memory、§15 宏、§8 备份 |
| [`04-TODO.md`](04-TODO.md) | **未完成项**（已完成能力见 §14.7、各专题「已实现」） |
| [`05-技术栈.md`](05-技术栈.md) | 技术选型与启动 |
| [`06-工作交接.md`](06-工作交接.md) | Agent 速览、易错点、关键路径 |
| [`08-chunk-chain-implementation.md`](08-chunk-chain-implementation.md) | Chunk 链切分与 repair |

## 专题（09–25）

| 文档 | 状态 | 内容 |
|------|------|------|
| [`09`](09-plugin-system-and-guidance-generate.md) | ✅ | 插件系统、guidance-generate |
| [`10`](10-plugin-conversation-host.md) | ✅ | 对话 host、批量 read/patch |
| [`11`](11-plugin-host-completion-and-lorebook.md) | ✅ | complete、lorebook API |
| [`12`](12-plugin-plot-summary.md) | ✅ v1.6+ | Historian / plot-summary |
| [`14`](14-st-macros-porting.md) | 备忘 | ST 宏扩展可行性 |
| [`26`](26-st-macros-compatibility.md) | ✅ A/B/C + CST | **ST ↔ 本地宏兼容对照表** |
| [`29`](29-cst-macros-compatibility.md) | ✅ D4 | **CST 宏引擎**（路线图 D0–D4 完成） |
| [`27`](27-embedded-character-book.md) | 定案 P2 | 角色卡内嵌 `character_book` 组装与 UI |
| [`28`](28-authors-note-layers.md) | ✅ Phase 1 | 作者注：default seed / 会话 / 角色 AN（Phase 2） |
| [`15`](15-conversation-messages-lazy-load.md) | ✅ | 消息 UI 懒加载 + virtua 虚拟列表 |
| [`17`](17-admin-console.md) | ✅ | 本机运维台、DEK 轮换 |
| [`18`](18-plugin-host-developer-api.md) | ✅ | 插件 API 表 |
| [`41`](41-plugin-host-generic-principles.md) | **定案 · 强制** | **宿主零特化（零字节）**：用户深恶痛绝功能特化；禁止 id/能力特化、改名洗白；CI 门禁 + §7 能力问 |
| [`42`](42-host-generic-audit-checklist.md) | ✅ **已归档** | Phase 0–3 完成；门禁 `check:host-no-plugin-ids`；须持续过能力问 |
| [`38`](38-plugin-sandbox-and-host-evolution.md) | ✅ Phase A+B | 插件沙箱、注入描述符、API 绑定（宿主选择器） |
| [`43`](43-plugin-api-binding-audit-checklist.md) | ✅ 已归档 | Sandbox 交叉：API 绑定 · 审计 · B4 权限；**A3 延后** |
| [`39`](39-plugin-context-and-prompt-assembly.md) | ✅ 已落地 | 二次 LLM 上下文块、`completeWithContext`（Historian + trace-keeper Separate） |
| [`40`](40-notification-center.md) | ✅ **已归档** | **通知中心**：`v-snackbar-queue` · localStorage · bell · `coreNotify` / `host.ui.notify`（NC0–NC5 · F1 · F3 · NC-V 2026-07-09） |
| [`20`](20-user-file-library.md) | ✅ **已归档**（2026-07-17） | 用户文件库 M1–M5 / 角色绑定宏 / 对话背景·BGM / 引用检查·批量导入 |
| [`46`](46-document-rag.md) | ✅ **已归档**（2026-07-17） | **独立文档 RAG（M4）**：知识库集合、切片、Lance、`boundKnowledge`、Markdown front matter 剥离 |
| [`21`](21-conversation-plugin-settings.md) | ✅ | 会话插件 Tab schema |
| [`23`](23-conversation-branches.md) | ✅ | S1–S5 + 顶栏分支树；persist `turnId` patch；from/to/total 副标题；§9.3 审计已关闭 |
| [`24`](24-regex-and-session-audit.md) | 主体 ✅ | 正则三阶段、debug 审计 |
| [`25`](25-security-deployment.md) | ✅ | 部署硬化、**API Key 隔离与磁盘加密** §15 |
| [`30`](30-plugin-trace-keeper.md) | ✅ v1 + segment · **§2.3 工具模式草案** | **迹录** `trace-keeper`：Together、Separate、TraceBundle、segment pinned；Agent 下拟 `trace_read` / `trace_init` / `trace_patch`（读→正文→写） |
| [`31`](31-main-layout-plugin-rails.md) | ✅ | **主布局三列 Grid**、插件 left/right rail、`routes` 路由门控、`hidden`、统一空态 |
| [`32`](32-plugin-user-settings-cache.md) | ✅ | 全局 `getUserSettings` 缓存 + 订阅（对齐 `DOC/devNotes/21` 会话 store · `a7ca4ea`） |
| [`33`](33-mobile-compatibility.md) | **Phase 1** | 40rem rail overlay + hidden 持久化；余 composer/安全区验收 |
| [`35`](35-group-chat.md) | ✅ **G0–G5** + 成员色 / 流式 speaker | **群聊**：segment、`speakerMode`、宏、成员色、组装后早下发 speaker、流式 `arousal.error` |
| [`36`](36-composer-slash.md) | ✅ **已归档**（2026-07-20） | **Composer Slash** S0–S4：`submitComposer`、`/goto`、`/@`、插件 `registerComposerSlashCommand`、补全浮层、Historian `/plot` |
| [`37`](37-st-import-settings-tab.md) | 定案 **P2** | **设置「导入」Tab**：ST 聊天记录 / 世界书 / 提示词预设（预设委托 `PromptsView` 原流程） |
| [`47`](47-graphify-optimization-backlog.md) | ✅ **已落地**（`Graphify`） | **Graphify 图谱审计**：server Import Cycles **0**；web / plugins 拆分；见 [`04`](04-TODO.md) §已归档 |
| [`48`](48-builtin-embedding-transformers.md) | ✅ **M1 核心已落地** | **内置 Embedding**：服务端 Transformers.js 固定 q8 / CPU 后路；profile 门禁、缓存加载、设置与重建提示已完成；输入上限 / prepare 限流 / 错误脱敏已加固；下载 SSE / 平台矩阵待续 |
| [`49`](49-backend-outbound-proxy.md) | ✅ | **后端出站代理**：`enableProxy` / `proxyUrl` / `proxyNoProxy`；Node 24.14+ `setGlobalProxyFromEnv`；restore 幂等 |
| [`50`](50-plugin-dungeon-maze-vision.md) | **P2 设想**（未合入 `main`） | **地下城迷宫**：设想与契约草案仍在 `50`；实现暂留 `maze` 分支，见 `04` P2 |
| [`51`](51-hybrid-fts-icu-lindera.md) | ✅ **已归档**（2026-08-16） | **Hybrid FTS：ICU + Lindera**：`lindera` / `icu` 已接入；M6 对照后保留 `zh-jieba`；见 [`04`](04-TODO.md) §已归档 |
| [`52`](52-graphify-rebuild-and-chat-list-optimization.md) | ✅ **已落地**（2026-08-17） | **图谱重建** + `chat-list-store` CL1–CL9；plugins 三环打断；旧 `server/graphify-out/` 清理；见 [`04`](04-TODO.md) §已归档 |
| [`52`](52-connection-panel-scope.md) | ✅ **已实现** | **连接面板作用域**：基础连接仅全局预设；生成参数按对话 / 全局分域；双列模态（窄屏 Tab）；无 panel-live |
| [`53`](53-agent-runtime-and-node-graph.md) | **§17 G0–G3/G5/G6 ✅** · 会话覆盖 · 臂嵌套 · 导出/导入 · 总闸强制 | **Agent**：图游标出站；剩余 **loop → G4 收束**（§17.12）；分支 `agent` |
| [`53`](53-memory-rebuild-batch-write.md) | **已实现** | **远期记忆重建分批写入**：按全局 `turnsPerFile` 分窗 embedding；旧表旁建新表，全部成功后再替换；见 [`04`](04-TODO.md) |
| [`99`](99-android-apk-vision.md) | 💡 **极低优先级** | **Android 单机 APK 设想**：领域层迁移动端、SQLite 替 chunk、Portable Bundle 导入导出；无排期 |

## 已归档（勿再新建同级文档）

| 原文件 | 去向 |
|--------|------|
| `07-vue-i18n-migration.md` | 已完成 → `00-alert.md` 一行 |
| `13-api-key-server-side-isolation.md` | → `25` §15.1 |
| `16-api-key-disk-encryption.md` | → `25` §15.2 |
| `22-performance-audit-and-optimization.md` | P0–P3 已落地 → `03` §14.5–14.7、`06` 摘要 |
| `DOC/devNotes/04` 对话分支 S1–S5 实现清单 | 2026-06-18 完成 → [`23`](23-conversation-branches.md) |
| `DOC/devNotes/04` P0 落盘 persist 缺 turnId | 2026-06-23 · `15c7900` → [`23`](23-conversation-branches.md) §6.4、[`03`](03-实现细节.md) §6.8 |
| `DOC/devNotes/04` P0 通知中心 NC0–NC-V | 2026-07-09 → [`40`](40-notification-center.md) · [`45`](45-notification-center-core-migration.md) §6.10 |
| `DOC/devNotes/04` P0 Composer Slash S0–S4 | 2026-07-20 · `fd80c7f` → [`36`](36-composer-slash.md) |
| `DOC/devNotes/04` P1 Hybrid FTS ICU + Lindera | 2026-08-16 → [`51`](51-hybrid-fts-icu-lindera.md) · [`03`](03-实现细节.md) §14.4.3 |

## 运维备忘

- **单 `DATA_DIR` 只跑一个 server**（勿 prod + dev 双开）；Lance 无跨进程写锁。
- **`memory/` 勿 Syncthing 同步**；损坏时设置页「重建远期记忆索引」。错误码 `memory_vector_index_corrupt`（503）。
- 用户规则：未明确要求不 git commit/push。
