# 插件系统 — 设计与实现

> **状态**：**已实现**（动态加载、`settingsSchema` 设置页、内置插件、全局 settings 导出/导入）。  
> **关联**：`DOC/devNotes/01` §7、`DOC/devNotes/03` §1.4、`DOC/devNotes/03` §6.8 `turn.plugins[]`；`plugins/README.md`。

---

## 1. 原则

| 项 | 定案 |
|----|------|
| 插件代码 | **`data/plugins/<pluginId>/`** 全局安装一次（`manifest`、`dist`、`locales`、`assets`） |
| 启用 / 排序 | **`data/{userId}/plugin-registry.json`**（分用户，设置页管理） |
| 插件参数 | **`data/plugins/<pluginId>/{userId}/settings.json`**（schema 在 manifest） |
| Hook 顺序 | registry 内 **`order` 升序**；同 phase 内小者优先 |
| 轮次 state | **`turn.plugins[]`**，跟 `turnId`；不污染可见 `userText` |
| 插件互依赖 | **默认互不依赖**：不得硬编码其它 `pluginId`、不得假定某插件已启用；协作仅经宿主管道（`body.plugins`、hooks 顺序）或 manifest 声明的 **强依赖 / capabilities**（`DOC/devNotes/09` §8.7，未实现前勿写跨插件分支） |
| i18n | 插件自带 **`locales/{en,zh}.json`** → 宿主 merge 到 **`plugins.{pluginId}.*`** |

---

## 2. 目录布局

```text
data/
  {userId}/
    plugin-registry.json     # 该用户：enabled + order
  plugins/
    {pluginId}/
      manifest.json
      dist/server.mjs | web.mjs
      locales/en.json | zh.json
      assets/                # 可选，全局默认资源（如 default.mp3）
      {userId}/
        settings.json        # 该用户插件参数
        assets/              # fileAsset 上传（自定义 mp3 等）
        secrets/             # 可选
```

**注册表路径**：`data/{userId}/plugin-registry.json`（每用户一份；**无**全局 `data/plugin-registry.json` 启动拷贝）。

---

## 3. manifest.json

```json
{
  "id": "guidance-generate",
  "name": "指导生成",
  "version": "1.0.0",
  "hooks": ["afterAssemblePrompts"],
  "settingsSchema": {
    "version": 1,
    "fields": [
      {
        "key": "systemPrefix",
        "type": "text",
        "labelKey": "systemPrefixLabel",
        "descriptionKey": "systemPrefixDesc",
        "default": "Please generate a reply according to this guidance together with the user's message: ",
        "maxLength": 4000
      },
      {
        "key": "reviseSystemPrefix",
        "type": "text",
        "labelKey": "reviseSystemPrefixLabel",
        "descriptionKey": "reviseSystemPrefixDesc",
        "default": "Please revise the assistant reply above according to this guidance while preserving the main meaning: ",
        "maxLength": 4000
      }
    ]
  },
  "ui": {
    "slots": [
      { "name": "composer-toolbar", "entry": "./dist/web.mjs" },
      { "name": "user-turn-footer", "entry": "./dist/web.mjs" },
      { "name": "assistant-turn-footer", "entry": "./dist/web.mjs" }
    ]
  }
}
```

### 3.1 settingsSchema 字段类型

| type | 说明 | 常用属性 |
|------|------|----------|
| `boolean` | 开关 | `default` |
| `integer` / `number` | 数字 | `min`, `max`, `default` |
| `string` | 单行 | `maxLength` |
| `text` | 多行 | `maxLength` |
| `enum` | 下拉 | `enum`, `default` |
| `fileAsset` | 用户上传文件 | `accept`, `purpose`, `visibleWhen` |
| `heading` | 分区标题（仅展示、不落盘） | `labelKey`，可选 `descriptionKey` |

可选：

- **`widget: "slider"`** — 与 `number`/`integer` 合用，设置页渲染滑块（如音量 0–1）。
- **`step`** — slider / 数字步进。
- **`visibleWhen`** — `{ "field": "soundSource", "equals": "custom" }` 条件显示。

文案键写在插件 **`locales/*.json`**，表单用 `labelKey` / `descriptionKey`（宿主 `t('plugins.{id}.{key}')`）。

---

## 4. HTTP API

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/plugins/registry` | 当前用户**已启用**插件元数据（含 `slots`、`webEntry`；**不**执行 web 模块） |
| GET | `/api/plugins/manage` | 设置页完整列表 + `settingsSchema` |
| PUT | `/api/plugins/registry` | 保存 `{ plugins: [{ id, enabled, order }] }` |
| GET/PUT | `/api/plugins/:id/settings` | 读写合并后的 settings |
| GET | `/api/plugins/:id/settings/export` | 导出全局 settings + registry `enabled`（见下） |
| POST | `/api/plugins/:id/settings/import` | 导入 envelope：schema 校验后整表写入 settings，并写 `enabled`（不改 `order`；无会话级） |
| GET | `/api/plugins/:id/dist/web.mjs` | 动态加载 Web 模块（需 JWT） |
| GET | `/api/plugins/:id/locales/:locale.json` | 插件 i18n |
| GET | `/api/plugins/:id/assets/:name` | 全局 bundled 资源 |
| GET | `/api/plugins/:id/user-assets/:name` | 用户上传资源（支持 `?access_token=`） |
| POST | `/api/plugins/:id/user-assets` | multipart 上传（`file` + 可选 `fieldKey`） |

**settings 可移植性（`arousal-plugin-settings-v1`）**

- **范围**：仅全局 `data/plugins/<id>/<userId>/settings.json` + `plugin-registry.json` 的 **`enabled`**；不含会话 `pluginSettings`、`secrets/`、`assets/`、`order`。
- **UI**：设置 → 插件 → 单插件对话框标题栏右侧「导入 / 导出」。
- **导入语义**：与 `PUT …/settings` 相同——`validatePluginSettingsStrict` 后整文件覆盖（缺键补 schema 默认；schema 外键丢弃）。目标机须已有该插件 registry 条目，否则 `plugin_not_found`。
- **envelope**：

```json
{
  "format": "arousal-plugin-settings-v1",
  "pluginId": "<id>",
  "pluginVersion": "<manifest.version>",
  "exportedAt": "<ISO8601>",
  "enabled": true,
  "settings": { }
}
```

发消息扩展（指导生成等）：

```json
{
  "plugins": {
    "guidance-generate": {
      "mode": "send",
      "guidanceText": "…"
    }
  }
}
```

`mode` 取值：

| mode | 触发 | `body` 额外字段 | 组装 |
|------|------|-----------------|------|
| `send` | composer 指导发送 | — | 指导 system 插在**最后一条 user 之后** |
| `regenerate` | 最后 user turn 指导再生 | `regenerateTurnOrdinal` | 同上 |
| `revise` | 助手 turn 指导修改 | `regenerateTurnOrdinal`、`assistantText`（当前 `activeReceiveIndex` 正文） | 末尾 append `assistant` + 指导 system |

`revise` 走再生落盘（**新增 swipe**），不覆盖当前 receive。

---

## 5. Web 宿主

### 5.1 聊天页 PluginHost

- `usePluginHost`：**进聊天页只拉 registry**；`web.mjs` 按 **manifest 声明的 slot 懒加载**（见 §5.4）。
- **Slot**：`PluginSlotMount` 在 `onMounted` 时对该 slot 调用 `ensureSlotPlugins(slotName)`，再渲染已注册按钮。
- **动作弹框**：`PluginFormDialogHost`（指导生成 send/regenerate/revise、对话导出等；与 settings 表单分离）。`submitKeys` 支持 `send` / `regenerate` / **`revise`**；字段含 **`json`**（`vanilla-jsoneditor`）；见 `PluginFormDialogDef` / `DOC/devNotes/18` §3.1。
- **生命周期**：
  - `host.lifecycle.onAssistantReplyPersisted` — 流式结束后服务端落盘成功（SSE `arousal.persist` 或非流式 JSON 的 `persist.ok`）时触发；**早于** `loadMessages` 与 UI 全量刷新。
  - `host.lifecycle.onAssistantReplyComplete` — `send` / `regenerate` 流程结束（含 `loadMessages` 之后）；适合不依赖落盘时刻的收尾逻辑。

### 5.4 Web 模块加载策略（slot 级懒加载）

| 时机 | 行为 |
|------|------|
| 进聊天页 `onMounted` | `GET /api/plugins/registry`；**不**立即 import 全部 `web.mjs` |
| 无 slot、仅 lifecycle 的 web 插件 | registry 就绪后 **eager** 加载（须在 `register()` 里挂 lifecycle） |
| `PluginSlotMount` 挂载某 slot | `ensureSlotPlugins(slotName)`：并行加载 manifest `ui.slots` **含该 name** 且已启用的插件 |
| 同一插件多 slot | 只 import / `register` **一次**（按 `pluginId` 去重） |
| locales | 与对应插件 **首次加载时** merge，非进页全量 merge |

**对作者的含义**：

1. **`manifest.ui.slots[].name` 必须列齐**本插件用到的 slot（如 `composer-toolbar`、`turn-block-head`、`assistant-turn-footer`）；漏声明则该 slot 出现时**不会**加载你的 `web.mjs`。
2. **`register(host)` 必须轻量**：只注册 slot 按钮 / 表单 / lifecycle；重逻辑放在 `onClick`、`onSubmit`、`runScope` 等 handler 内。
3. **大依赖**在 handler 里再 `import()`，不要写在模块顶层。
4. **仅 lifecycle、无 slot** 的插件（未来）：manifest 不写 slots → 进聊天即加载；适合 `reply-complete-sound` 若去掉 composer 试听钮仍要听音的场景。
5. 首帧某 slot 按钮可能 **短暂空白**（await 加载）；加载完成后 `slotButtonRevision` 触发重绘。

宿主 API（聊天页 inject `PLUGIN_HOST_KEY`）：

- `ensureSlotPlugins(slotName: string): Promise<void>`
- `ensurePluginById(pluginId: string): Promise<void>` — 极少用；表单 / settings companion 等需确保已 register 时（设置 `v-dialog` teleport 后勿依赖与 `HomeChat` 的 inject 树，须 prop 下传 `pluginHost` 再调用）
- `registryLoaded` — registry 是否已拉取（原 `loaded` 别名仍保留）

### 5.2 设置页 → 插件 Tab

- 列表：名称、版本、hooks；**拖曳排序**、**启用开关**。
- **设置**按钮：按 `manifest.settingsSchema` 自动生成表单（`PluginSchemaForm`）。
- **enabled** 只写在 **registry**，不写 settings。

### 5.3 对话读写宿主

批量 read/patch 见 **`DOC/devNotes/10-plugin-conversation-host.md`**（`host.conversation`、`runScope`、`render`、`ui.progress` 等）。

### 5.6 对话设置 → 插件 Tab（`DOC/devNotes/21`）

- manifest 可选 **`conversationSettingsSchema`**（结构与 `settingsSchema` 相同）。
- `GET /api/plugins/manage` 返回 `conversationSettingsSchema`、`hasConversationSettings`。

### 5.7 对话流插件区块（规划）

> **状态**：未实现（2026-08-13 定案方向）。宿主提供通用的第三类对话流区块，供任意插件落盘和展示插件产出；**不是** user / assistant，也不包含任何特定插件业务字段。

- 规划 API：`host.conversation.appendPluginBlock(...)`；调用插件身份由 scoped host 自动写入，内容形状保持通用 / opaque。
- 区块在对话流中按时间顺序渲染，允许插件提供展示内容或结构化数据；默认**不参与**聊天 prompt 组装、不触发 user / assistant 的发送与再生语义。
- 需要纳入模型上下文时，插件应使用既有通用 prompt / context-block 能力显式注入，不能依赖区块被隐式当作 role message。
- 宿主只负责存储、排序、渲染壳和权限；任何游戏日志、摘要、工作流结果等解释与 UI 属于对应插件。
- 对话齿轮 **`ConversationContextSettings`** 增加 **插件** Tab：仅 **enabled** 且含会话 schema 的插件；`PluginSchemaForm` 自动保存到 `pluginSettings[pluginId]`。
- 字段可选 **`conversationInherit`** + **`inheritFromGlobalKey`**：清空表单项 → PATCH 传 `null` 删键，运行时继承全局 `settings.json`。
- **不得**在其它宿主 Tab（绑定、资料库等）硬编码插件字段。

### 5.5 出站补全与资料库条目

已实现；完整 API 表见 **`DOC/devNotes/18-plugin-host-developer-api.md`** §3.6–§3.8、§5。产品定案见 **`DOC/devNotes/11`**；Historian（剧情纪要）示例 **`DOC/devNotes/12`**。

---

## 6. 服务端 PluginHost

- `loadEnabledServerPlugins(userId)`：读该用户 registry，动态 import `dist/server.mjs`。
- Hook 已实现：**`afterAssemblePrompts`**、`resolveTurnPluginEntries`（指导生成落盘）。
- **`api.getUserPluginSettings(pluginId)`**：读合并后的 `{userId}/settings.json` + schema 默认值。

---

## 7. 内置插件

### 7.1 `guidance-generate`（指导生成）

| 模式 | Slot | 弹框字段 | 宿主 API |
|------|------|----------|----------|
| 指导发送 | `composer-toolbar` | **指导发送** / **指导润色** 双 Tab：发送=用户文+指导；润色=原文 `userText` + 润色后 `polishedText` | 发送：`sendWithPlugins`；润色：`complete` + **`host.chat.send(polishedText)`** |
| 指导再生 | `user-turn-footer`（最后 user turn） | 用户文 + 指导文 | `host.chat.regenerateWithPlugins` |
| 指导修改 | `assistant-turn-footer` | 当前助手回复（只读）+ 指导文 | `host.chat.regenerateWithPlugins`（`mode: 'revise'`） |

**设置页**（`settingsSchema`，三大块 + `heading` 分区）：

| 区块 | 键 | 用途 |
|------|----|------|
| **指导发送**（含再生） | `injectionOrderSend` | send / regenerate 注入档位 |
| | `guidanceRole` | 指导正文注入 role（`system` \| `user` \| `assistant`，默认 `system`） |
| | `systemPrefix` | 指导正文前缀 |
| **指导修改** | `injectionOrderReviseAssistant` | 助手草稿档位 |
| | `injectionOrderReviseSystem` | 指导句档位 |
| | `reviseGuidanceRole` | 指导句 role（默认 `system`；Gemini 末条须 user 时改 `user`） |
| | `reviseSystemPrefix` | 草稿与指导正文之间的前缀 |
| **指导润色** | `polishSystemPrefix` | 润色二次 LLM system 指令（只输出润色后的用户输入） |
| | `polishHistoryTurns` | `conversation.transcript.tail` 的 `tailCount`（默认 8，0～40） |

**指导润色 Tab（仅指导发送弹框）**：宿主表单 `tabs`（指导发送 / 指导润色）。字段：`userText`（原文，不覆盖）+ `polishedText`（润色结果）+ 指纹 `polishSource`。流程：点「指导润色」（原文非空）→ `prepareContextBlocks` + `complete`（`system` 历史 → `user` 原文 → `system` 润色前缀）写入 `polishedText` 且 `polishSource = userText` → 点「发送」（`polishedText` 非空且原文未改）走 **`host.chat.send(polishedText)`**（无指导注入）。权限：`plugin.complete` + `conversation.read`。

**Prompt · send/regenerate**：指导消息插在**最后一条 user 之后**（depth 0）；role 为 **`settings.guidanceRole`**（默认 `system`）；前缀 **`settings.systemPrefix`**。

**Prompt · revise**：append **当前助手草稿**（固定 `assistant`）+ 指导句（role 为 **`settings.reviseGuidanceRole`**，默认 `system`）；前缀 **`settings.reviseSystemPrefix`**。Gemini 等禁止以 model 收尾时，将 `reviseGuidanceRole` 设为 `user`。

**落盘**：`turn.plugins[].payload` 含 `mode`（`send` | `regenerate` | `revise`）与 `guidanceText`。

### 7.2 `reply-complete-sound`（完成提示音）

- **纯 Web**（无 server hook）；声明 `composer-toolbar` 时随输入区 slot 懒加载 `web.mjs`。
- **主触发**：`onAssistantReplyPersisted`（落盘成功即播，避免后台标签在 `loadMessages` / 滚动节流期间延迟数分钟）。
- **兜底**：`onAssistantReplyComplete`；同一请求的 `traceId` 已播则跳过（去重）。
- **默认音**：`assets/default.mp3`（bundled）。
- **settings**：`soundSource`（default/custom）、`soundFile`（fileAsset 上传）、`repeatCount`、`repeatGapMs`、`volume`（slider 0–1）。
- **Composer**：试听按钮（▶），非启用开关。
- **部署**：运行时加载 `data/plugins/<id>/dist/web.mjs`；仓库 `plugins/*/dist` **不入库**，由 `build.mjs` / `ensurePluginDist` 生成后 sync 到 `data/plugins/`（见 `plugins/README.md`）。

---

### 7.3 `swipe-cleaner` / `conversation-export`

见 **`DOC/devNotes/10-plugin-conversation-host.md`** §6。

---

## 8. 插件作者指南

### 8.1 仓库与注册

1. `plugins/{id}/`：`manifest.json`、`src/`、`build.mjs`（产出 `dist/`，**不提交**）、`locales/`、`settings.json` 模板。
2. 写入 `plugins/bundled-registry.json`（或 `npm run generate:bundled-registry`）；`npm run build` / `npm start` / `npm run build:plugins` 会编 dist 并 sync。
3. Server hook（可选）：`src/server` → `dist/server.mjs` export `afterAssemblePrompts` 等；读 `api.getUserPluginSettings`。

### 8.2 manifest 与 slot 声明

```json
"ui": {
  "slots": [
    { "name": "composer-toolbar", "entry": "./dist/web.mjs" },
    { "name": "assistant-turn-footer", "entry": "./dist/web.mjs" }
  ]
}
```

- **`name`** 必须与宿主 DOM 上的 slot 一致（`PluginSlotMount` 的 `slot-name` / `data-plugin-slot`）。
- 同一插件多个 slot 可共用一条 `entry`；宿主对每个 slot **懒加载**，但 `register()` 只执行一次。
- **漏写 slot** → 该位置的按钮/逻辑永远不会加载。

### 8.3 `register(host)` 性能约定

| 应该 | 不应该 |
|------|--------|
| `registerSlotButton` / `registerFormDialog` / `lifecycle.on*` | 顶层 fetch 全量对话、拼大 HTML、读大文件 |
| handler 内按需 `await` 重活 | 模块加载时 `for` 循环处理全部 turns |
| 大库在 `onClick` 里 dynamic import | 顶层 import 巨型第三方库 |
| `host.pluginKey('tooltip')` 引用 i18n | 硬编码中文（settings 页除外） |

### 8.4 Web 能力速查

- **Slot 按钮**：`host.registerSlotButton(slot, { id, icon, tooltipKey, class, when, disabled, onClick })`；外观扩展：`host.registerStyles(css)`（见 `DOC/devNotes/18` §3.1）
- **动作弹框**：`host.registerFormDialog` + `host.openFormDialog`（字段类型见 `DOC/devNotes/18` §3.1；宿主 `PluginFormDialogHost` 支持 `radio` / `integer` / `textarea` / **`json`**（`vanilla-jsoneditor`），以及弹窗 `maxWidth` / `height`）
- **对话批处理**：`host.conversation.runScope` / `runBatch`、`getMeta`、`host.render.*`、`host.ui.progress` — 见 DOC/devNotes/10
- **插件间协作（规划）**：`host.capabilities.register` / `get` — 见 §8.7
- **资源包导入（规划）**：`host.assets.importBundle` — 见 §8.8
- **Notify / Confirm**：`host.ui.notify` / `host.ui.confirm`
- **发消息扩展**：`host.chat.send` / `sendWithPlugins` / `regenerateWithPlugins` + server `resolveTurnPluginEntries`
- **插件区块（规划）**：`host.conversation.appendPluginBlock` — 插件内容显示在对话流，但不作为 user / assistant 消息；见 §5.7

### 8.5 加载时机（避免「我的插件没反应」）

| 插件类型 | 何时加载 `web.mjs` |
|----------|-------------------|
| 声明了 `composer-toolbar` | 输入区挂载时（进聊天即有） |
| `turn-block-head` | 每轮 `ChatTurnBlock` 章回 divider 下方首次渲染时 |
| 仅 `assistant-turn-footer` | 助手气泡 footer 首次渲染时 |
| 仅 `user-turn-footer` | 用户气泡 footer 首次渲染时 |
| `slots: []` 且无 slot 名 | 进聊天页 registry 后 eager |
| registry `enabled: false` | 永不加载 |

### 8.6 验收自检

- [ ] manifest `slots` 与代码里 `registerSlotButton` 的 slot 名一致
- [ ] `register()` 在 DevTools Performance 里 < 几 ms 级
- [ ] 禁用插件后聊天页无该插件请求（Network 无对应 `web.mjs`）
- [ ] locales 键在 `locales/en.json` 与 `zh.json` 成对存在

### 8.7 插件间协作：能力注册表（规划）

> **状态**：**未实现**。定案扩展方向：提供方向宿主 **注册能力**，消费方经宿主 **查询并转发**，禁止插件直接 `import` 另一插件的 `web.mjs`。  
> **正则（2026-06-08）**：**不**经 capabilities；已定为宿主原生 **`host.regex`**（**`DOC/devNotes/24`** §2）。下文 `regex-transform` 示例**废止**，仅作能力模型参考。

#### 背景

- 今日 Web 插件仅在 `register(host)` 里挂 slot / 表单 / lifecycle；**无**插件互调 API。
- 消费方若需复用宿主逻辑（如导出时应用正则），走 **`host.regex`**；其它插件专属能力仍可用 capabilities 规划。
- Server 侧已有 **hook 链**（`afterAssemblePrompts` 等），按 registry `order` 串联；Web 侧需要对称的 **显式能力面**，而非隐式耦合。

#### 模型

```text
┌─────────────────────┐     host.regex.*（原生，DOC/devNotes/24）    ┌──────────────────┐
│ conversation-export │ ───────────────────────────────► │ 宿主 regex 引擎   │
│ plot-summary 等     │     listRules / applyText         │ regex-rules.json │
└─────────────────────┘                                   └──────────────────┘

（其它插件互调，仍规划 capabilities 注册表，与 regex 无关）
```

**原则**：

| 项 | 定案 |
|----|------|
| 注册 | 能力提供方在 **`register(host)`**（或模块加载后一次性）向宿主提交 **具名能力对象** |
| 查询 | 消费方 **`host.capabilities.get(providerPluginId)`**；无则 `null`（未安装 / 未启用 / 未加载 / 未注册） |
| 调用 | **仅经宿主转发**（校验 enabled、捕获异常、可选 toast）；消费方不得持有提供方模块引用 |
| 数据 | 能力实现仍读 **提供方** `settings.json`；消费方传 **ruleId / 选项** 等参数，避免复制整份 rules |
| 与 hook 区别 | hook 改 outgoing / 落盘链路；capabilities 为 **任意可复用函数面**（含只读 transform） |

#### 拟定 API（Web）

```ts
/** 宿主侧（规划） */
interface PluginCapabilitiesRegistry {
  /** 提供方注册；同一 pluginId 重复 register 覆盖或 merge（实现时二选一并写死） */
  register(providerId: string, caps: Record<string, unknown>): void
  /** 已启用且已 register 的 provider；否则 null */
  get(providerId: string): Record<string, unknown> | null
  /** 列出当前可用的 providerId + 可选元数据（name、version） */
  list(): { id: string; name?: string; version?: string }[]
}

/** PluginWebHost 扩展（规划） */
host.capabilities: PluginCapabilitiesRegistry
```

**正则消费方示例**（`conversation-export`，定案 · **`host.regex`**）：

```js
const rules = await host.regex.listRules({ phases: ['display'] })
// 导出对话框多选 ruleIds …
text = await host.regex.applyText(text, selectedRuleIds, {
  phase: 'display',
  field: 'assistant',
  tailOrdinal,
})
```

**capabilities 提供方示例**（其它插件，拟）：在 `register(host)` 内 `host.capabilities.register(pluginId, { … })`，消费方 `host.capabilities.get(providerId)`。

#### 加载与 enabled

| 场景 | 行为（规划） |
|------|----------------|
| provider **未启用** | `get` 返回 `null`；消费方隐藏相关 UI |
| provider 已启用但 **web.mjs 未加载** | 消费方在需要前 `await host.ensurePluginById(providerId)`，再 `get` |
| provider 无 slot、仅 capabilities | manifest `slots: []` → 进聊天 **eager** 加载，以便 `register` 提交能力 |
| 卸载 / 禁用 | 宿主从表移除；消费方 `get` 立即为 `null` |

#### manifest（可选，后续）

可在 `manifest.json` 增加声明，供设置页或消费方静态发现（**非** v1 必需）：

```json
{
  "capabilities": {
    "provides": ["regex.apply", "regex.listRules"],
    "requires": []
  }
}
```

enforce 与版本协商留待实现；v1 以运行时 `register` + `get` 为准。

#### 与 DOC/devNotes/10 场景

| 场景 | 推荐路径 |
|------|----------|
| 正则 **改盘**（批量） | `POST .../regex/apply` 或 `runBatch` + 宿主引擎（**`DOC/devNotes/24`**） |
| export **只读**清理后再 HTML | `host.regex.applyText`（`display`） |
| 仅 outgoing 不改盘 | 宿主 regex `outgoing` 阶段；插件 hook 在其后 |

详见 **`DOC/devNotes/10`** §6.2（export）、§6.3（正则原生）、**`DOC/devNotes/24`**。

#### 实现清单（Web）

- [ ] `createPluginWebHost`：`capabilities` 注册表 + `get` / `list`
- [ ] `createScopedPluginHost`：`register` 时绑定 **当前 pluginId** 为 provider
- [ ] `usePluginHost`：禁用插件时 unregister；`ensurePluginById` 与 capabilities 联动
- [ ] `PluginWebHost` 类型与 DOC/devNotes/09 §8.4 速查
- [x] 正则原生 + `host.regex`（**`DOC/devNotes/24`** · 2026-06-10）；`conversation-export` 消费导出勾选规则
- [ ] Server 侧 capabilities（可选，后续）

#### 非目标（v1）

- 插件间直接 `import` / 共享闭包
- 宿主替插件实现业务逻辑
- 跨浏览器标签 / 跨用户的 RPC

### 8.8 资源包导入：`host.assets.importBundle`（规划）

> **状态**：**未实现**（2026-08-12 定案方向）。  
> **动机**：插件 catalog / Mod 常含 **多份 JSON + 大量图片**；逐文件 `fileAsset` 不适用。宿主提供 **generic zip 解压 + 落盘 + 回调插件**，业务校验与 **`catalog-manifest.json`** 由 **插件** 写入，宿主零领域特化。

#### 模型

| 角色 | 职责 |
|------|------|
| **宿主** | 接收 `.zip` → 安全解压 → 写入 `data/plugins/{pluginId}/{userId}/assets/{bundleId}/` → 调用插件 **`onBundleImported`** |
| **插件** | 校验解压结果（JSON Schema、路径、图片类型等）→ 更新 **`catalog-manifest.json`**（或其它插件自有索引）→ 返回 `{ ok, … }` |

**`bundleId`**：zip **文件名去扩展名**、经 sanitize（同 `fileAsset`  basename 规则；非法则 400）。

**落盘根**（定案）：

```text
data/plugins/{pluginId}/{userId}/assets/{bundleId}/
  <config-a>/          # 一份配置 = zip 内一个顶层文件夹
    catalog/
      equipment.json
      enemies.json
    assets/
      …
  <config-b>/
    …
```

- zip 内 **每个顶层目录 = 一份独立配置**（多 Mod / 多主题并存）；
- 同 `bundleId` **再次导入** → **整目录替换**：先完整解压到同级临时目录并通过安全检查 / 插件校验，再整体替换目标目录；任一步失败均保留旧目录。

#### zip 约定（作者侧 · 非宿主 enforce）

```text
forest-pack.zip
  forest-campaign/
    catalog/equipment.json
    catalog/enemies.json
    catalog/skills.json
    assets/equipment/knife.png
    assets/enemies/goblin.png
  ice-campaign/
    catalog/…
    assets/…
```

宿主 **不** 解析 `catalog/*.json` 内容；仅保证解压路径合法。

#### 拟定 API

**Web**（`PluginWebHost` 扩展）：

```ts
host.assets.importBundle(file: File): Promise<{
  ok: true
  bundleId: string
  root: string              // 相对 user-data，如 assets/forest-pack
  pluginResult?: unknown    // onBundleImported 返回值
}>
```

**REST**：

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/plugins/:pluginId/bundles/import` | `multipart/form-data`，字段 `file`（`.zip`） |

**Server 插件**（可选 export）：

```ts
onBundleImported(ctx: {
  bundleId: string
  rootAbs: string           // 绝对路径：…/assets/{bundleId}
  rootRel: string           // 相对 plugin user-data：assets/{bundleId}
  configDirs: string[]      // zip 内顶层目录名列表（仅目录）
}, api: PluginServerApi): Promise<{ ok: boolean; error?: string }>
```

临时目录解压成功后才调用；`onBundleImported` 抛错或 `{ ok: false }` → 路由返回 422 并删除临时目录，**不**替换现有 bundle。只有校验成功后才整体替换目标目录。

#### 安全（宿主 enforce）

- **Zip slip**：拒绝 `../`、绝对路径、盘符路径
- **扩展名白名单**：默认仅 `.json`、`.png`、`.webp`、`.jpg`、`.jpeg`（manifest 可选 `importBundle.accept` 扩展）
- **单文件 / 总包 / 条目数** 上限（与 `fileAsset` 5MB 独立配置，建议包级 50MB 量级 — 实现时写死）
- **仅解压**；不在宿主内跑 catalog 业务逻辑

#### 读资源（配套 · 规划）

现有 `GET …/user-assets/:name` 仅 **扁平单文件名**。bundle 子路径需 **generic** 扩展，例如：

`GET /api/plugins/:pluginId/user-assets/*`（path 相对 `assets/`，防 traversal）

或插件 server action 按需读图；**优先宿主 generic 通配**，避免每个插件自建读文件 action。

#### 与 settings 导入区别

| | settings import | importBundle |
|--|-----------------|--------------|
| 内容 | 单 JSON envelope | zip（多 JSON + 二进制） |
| 落盘 | `settings.json` | `assets/{bundleId}/**` |
| 后续 | 无 | **`onBundleImported`** → 插件写 manifest |

#### 实现清单

- [ ] `POST …/bundles/import` + `adm-zip`（或等价）解压
- [ ] `host.assets.importBundle` Web 封装
- [ ] `onBundleImported` 调度（已启用 server 插件）
- [ ] `user-assets` 子路径 GET（或等价 generic asset URL）
- [ ] 设置页 / 插件 UI 可选「导入资源包」按钮（调用 `host.assets.importBundle`）

---

## 9. 宿主能力演进与沙箱（规划）

> **详案**：[`DOC/devNotes/38-plugin-sandbox-and-host-evolution.md`](38-plugin-sandbox-and-host-evolution.md)

| 主题 | 摘要 |
|------|------|
| 注入描述符 | `resolveAfterAssemblePromptsAddition` 返回 `{ role, content, position: { kind:'chat', depth, order } }`；宿主 post-user 区 splice；废弃 guidance 整包 `messages` 路径 |
| order 定案 | ST 一致：**小=近 user，大=近栈底** · guidance **1** · trace-keeper **999** |
| 二次 LLM 拼 prompt | **`DOC/devNotes/39`** · 扩展 `prepareContext` + `assemblePluginPrompt`（两步） |
| 沙箱 | Worker + Host API 代理；当前同进程 `import` 无隔离 |
| 性能 | 描述符改造后再沙箱；整包 messages IPC 粗估 +5～50 ms |
| 分期 | Phase A 注入 → Phase B Worker（**已落地**）；API 绑定：宿主 `apiPreset` 选择器 |

---

## 10. 插件作者清单（简表）

1. `plugins/{id}/manifest.json` + `src/` + `build.mjs` + `locales/`（`dist/` 本地生成、不入库）。
2. 登记 `plugins/bundled-registry.json`（见 `plugins/README.md`）。
3. Web：`host.pluginKey('…')`；slot / lifecycle / 表单按需注册；**遵守 §8.3 轻量 register**。
4. Server：export hook；读 `api.getUserPluginSettings`。
5. 需要上传文件：`fileAsset` + `accept`。

---

## 11. Syncthing

| 层级 | 路径 |
|------|------|
| 权威 | `{userId}/plugin-registry.json`、`plugins/*/manifest.json`、`plugins/*/{userId}/settings.json` |
| 权威 | `plugins/*/{userId}/assets/`（用户上传） |
| 权威 | `chats/**/turn-*.json`（含 `turn.plugins`） |
| 全局代码 | `data/plugins/{id}/`（manifest/dist/locales/assets，通常各节点一致） |

## 12. 验收参考

- [x] 设置 → 插件：列表、排序、启用、schema 表单保存。
- [x] 指导生成：弹框、注入、可配置 `systemPrefix`。
- [x] 完成提示音：默认 mp3、自定义上传、重复次数、音量 slider。
- [x] 分用户 registry 互不影响。
- [x] slot 级懒加载：进聊天仅 registry；`assistant-turn-footer` 等 slot 首次挂载才拉对应 `web.mjs`。
