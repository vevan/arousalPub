# 迹录（Trace Keeper）插件 — 设计定案

> **状态**：**已实现（v1 · 2026-06）**；**工具模式 = 已落地骨架（2026-11-24）**，见 §2.3（`trace_read` / `trace_init` / `trace_patch` + 本地节点 `trace-keeper.exists` + Agent 禁双写）。  
> **插件 id**：`trace-keeper` · **英文名** Trace Keeper · **中文名** 迹录  
> **关联**：`DOC/devNotes/09` 插件系统、`DOC/devNotes/11` 出站补全、`DOC/devNotes/18` 宿主 API、`DOC/devNotes/21` 会话插件设置、`DOC/devNotes/24` 正则剥块、`DOC/devNotes/12`（分槽：Historian 写 lore，迹录**不写 lore**）、**`DOC/devNotes/53`**（Agent · 读→正文→写相位与流式）。

### 实现摘要（2026-06）

| 能力 | 实现 |
|------|------|
| Together 落盘 | `resolveTurnPluginEntriesFromAssistant` 解析 `<ex-trace-keeper>` → `turn.plugins[]` |
| 记忆语料剥离 | manifest `memory.stripBlockTags: ["ex-trace-keeper"]`（用户开启剥离时自动并入；见 `DOC/devNotes/03` §14.4.4） |
| 组装注入 | `resolveAfterAssemblePromptsAddition`：system 仅 **格式说明 + sample**；历史 state 由正则保留在 assistant 正文；计入 token 预算且不可 trim |
| Separate 补生成 | `POST …/regenerate-separate` → **`completeWithContext`**（`DOC/devNotes/39`）；`conversation.transcript` 窗口 + `stripBlockTagsOnToTurn`；`TRACE_KEEPER_SEPARATE_LAYOUT`；可省略 `fallbackToChat`（宿主默认 true） |
| 侧栏 | `host.ui.panel` · live/pinned；只读 `plugins[]` 渲染；无 snapshot **空态+原因**（§4.4）；最后一轮可 Separate |
| Swipe | 按 `receiveId` 多 snapshot（`mergeTurnPluginEntry`） |
| 套件 | 用户 settings `bundleList` + 内置 `scene-tracker-default`；设置页编辑器 |
| 插件互依赖 | **无**；不硬编码其它 `pluginId`（见 `DOC/devNotes/09` §1） |

---

## 1. 定位

迹录是 **RP 场景状态追踪**插件：用 LLM（默认 **Together** 模式）在助手回复中产出结构化 JSON，解析后按轮落盘，并在 **左侧插件 rail** 用用户自定义 **Handlebars 模板 + CSS** 渲染面板。

| 项 | 定案 |
|----|------|
| 与 Historian | 互补；Historian 写资料库摘要；迹录 **不注入 lore** |
| 与 memory | 无关；state 不走 Lance hybrid |
| 与其它插件 | **无强依赖**；不读取、不分支其它 `pluginId`；与其它插件 payload 同经宿主组装 / 落盘管道并列生效 |
| 引擎 vs 内容 | 插件提供 **引擎**；字段 / UI 由用户 **TraceBundle（套件）** 定义，仓库只附带 **基础样例** |

---

## 2. 生成模式

### 2.1 Together（默认）

主对话一次生成：**扮演正文 + `<ex-trace-keeper>` 块**。

```text
用户消息
  → afterAssemblePrompts：注入格式说明 + **sampleState 样例**（历史 state 由 outgoing 正则保留在 assistant 内，见 §10）
  → 主模型回复（含 <ex-trace-keeper>{…}</ex-trace-keeper>）
  → 落盘：解析 JSON → turn.plugins[trace-keeper]；regex 剥 outgoing/persist/display（§8）
  → 侧栏：Handlebars(template)({ data: state, meta }) → host.ui.panel.setHtml
```

### 2.2 Separate（补生成）

解析失败或用户手动刷新：`POST /api/plugins/trace-keeper/regenerate-separate`。Server 侧 `regenerateSeparateState` 经宿主 **`completeWithContext`**（**`DOC/devNotes/39`**）：

```text
prepareTraceKeeperSeparateContextBlocks
  → conversation.transcript（fromTurn…toTurn = separateTurnCount 窗口）
  → stripBlockTagsOnToTurn: ['ex-trace-keeper']（仅 target 轮 assistant）
  → formatPluginContextBlocks → <dialogue> 块
  → TRACE_KEEPER_SEPARATE_LAYOUT（user: dialogue + system: separateSystemPrompt + sample）
  → plugin.complete（json_object；未绑 apiConfigId 时默认回退 activePresetId）
  → parseLlmTraceKeeperJson（失败则 extractTraceKeeperState）→ 双写 turn.plugins[] + assistant 正文
```

侧栏 live 且最后一轮无 snapshot 时显示按钮。

**LLM JSON 解析**（插件内，非宿主）：全局设置 **`repairLlmJson`**（默认开，文案「尝试自动修复 JSON」）。开启时 `parseLlmTraceKeeperJson` 在 `JSON.parse` 失败后再用 [`jsonrepair`](https://www.npmjs.com/package/jsonrepair) **一次**（受 `MAX_STATE_BYTES` 约束）；**截断未闭合**的输入不 repair。repair 成功后还须保持原字面量：缺值、`NaN`/`undefined`、前导零数字、或 repair 改了类型/发明了字段值，一律视为失败，Together 默认开启时也不会把这类坏 state 写成可用快照。Together / Separate 均走同一套解析：整段 JSON 或 `rewriteAssistantTraceBlocks`；成功时把块改写成 canonical JSON，使 **正文与 `turn.plugins[]` 快照同源**。多个非空块时，**任一**块仍无效则不写快照（不得用兄弟有效块顶替）。用户改正文：非严格；无效时弹窗「取消 / 修复（仅 repair 开且可修）/ 保存」；选保存则正文保持无效并清除快照。侧栏 `patch-state` / sample **始终严格**。`jsonrepair` 为仓库根 **devDependencies**（打进插件 dist）。

### 2.3 工具模式（2026-11-24 · 与 Agent 并存）

> **状态**：**已落地骨架**（read/init/patch + 本地 exists 节点 + live-state + Agent 开关禁双写；侧栏/Separate 交互待手工验收）。与 §2.1 Together / §2.2 Separate **并列保留**；会话 **Agent 模式 on**（[`53`](53-agent-runtime-and-node-graph.md) §1.0）时走工具路径，**同一轮禁止 Together 夹带与 tool 回写双写**。
> **实现要点**：`pluginData` 会话文件 `live-state.json`；`trace_patch` 写 live；persist 时 `resolveTurnPluginEntriesFromAssistant` 在工具模式下读 live 落 `turn.plugins[]`。

#### 2.3.1 动机

Together 把「扮演正文 + 整表 JSON」绑在同一次 completion：易漂移、难字段级 patch、正文流式与块解析互相干扰。工具模式把迹录拆成 **读 → 正文 → 写**，写操作**必须**依据已产出正文，故 **patch 必然发生在正文之后**（产品因果，非边角）。

#### 2.3.2 模式开关

| 模式 | 何时 | 迹录行为 |
|------|------|----------|
| **原始** | Agent off（或迹录强制 Together） | §2.1 / §2.2 不变：注入 + 块解析 / Separate |
| **工具** | Agent on 且迹录启用 tool 面 | **关闭**本轮 Together 注入与 `resolveTurnPluginEntriesFromAssistant` 块落盘；改走 manifest `tools[]` + `runTool` |

- 侧栏 live/pinned、Handlebars、`patch-state` 人机编辑：**两种模式共用**同一 `turn.plugins[]` 权威源。  
- Separate：工具模式下可作为「补枪」旁路保留（仍 `completeWithContext`），或改为只调 `trace_patch`；**待实现时二选一定案**，默认倾向 **保留 Separate 作失败兜底**。

#### 2.3.3 工具面（插件内 · OpenAI 安全名）

宿主 **零** 迹录字段特化；下列名称仅出现在 `plugins/trace-keeper/manifest.json` 与插件实现（下划线、无点号）。

| Tool / Node | 相位 | 作用 | 约束 |
|------|------|------|------|
| `trace_read` | **正文前 · tool** | 读最近 **X** 轮迹录 snapshot + live；X 默认来自设置 **`toolReadTurnCount`**（用户/会话，1～40，默认 8）；参数 `turns` 可临时覆盖 | 只读；返回 opaque JSON；**LLM 可调** |
| `trace-keeper.exists` | **本地 node** | 判断当前 epoch 是否已有 live / turn snapshot | **非 tool**：`manifest.nodeTypes` + `runNode`；`outputs.ok` / `exists`；配 if/else `prev_node_ok`；**不对模型暴露** |
| `trace_init` | **`phase=write` · tool** | 无既有 tracker 时初始化 state（常自 `sampleState`） | **仅**无 live/turn snapshot 时成功；已有数据 → `already_initialized`，应改用 `trace_patch`（与 patch **互斥用途**） |
| `trace_patch` | **正文后 · tool** | 字段级 **replace / add / remove**（禁止整表盲写） | RFC6902 子集 ops；见 §2.3.7；合并进当前 live 基线后落 `turn.plugins[]` |

- **读在正文前、写在正文后**：与 [`53`](53-agent-runtime-and-node-graph.md) §1.1 C→D 及 §16 相位模型对齐。  
- 单轮内可多次 `trace_read`；`trace_patch` 可多次，但须在 **正文已提交（见 53 §16.2）之后**。  
- 不向模型暴露 notes 式人机-only API；人机 `patch-state` 仍走 `serverActions`。

#### 2.3.4 相位因果（迹录视角）

```text
正文前（顺序可交错，勿漏）：绑定检索
  + [可选] 节点 trace-keeper.exists → if/else（prev_node_ok：有数据走 patch 侧；否则 init）
  + [可选] trace_init（仅 absent）+ trace_read
  → 助手正文（用户可见气泡 · 流式；提交后锁定，write nudge 不得 clear）
  → trace_patch（单次、全字段 ops；仅已有数据时）
  → 落盘 turn.plugins[] · 侧栏刷新
```
（exists 由宿主调插件 `runNode`，不经模型 tool_calls；branch 求值见 53 G5。）

> **落盘**：工具模式下仅当本轮 Agent **成功调用过** `trace_patch` / `trace_init` 时，才把 live-state 写入 `turn.plugins[]`；无写工具则不落盘（避免「未 patch 却像写入了追踪器」）。编辑同步等旁路不传 `agentCalledToolNames`，仍可读 live。  
> **滑动独立**：每次 Agent 请求带 `agentRunId`；live staging 按 run 重植基线（再生时基线为 `ordinal < regenerateTurnOrdinal` 的 snapshot），同 turn 其它 receive 不串味。  
> **write 次数**：由流水线 `maxCalls` / manifest 约束（`trace_init` 默认 1）；`trace_init` 与 `trace_patch` **用途互斥**（有数据只用 patch，无数据才 init），同轮可先 init 再 patch。

**禁止**：已有 trace 数据时再调 `trace_init`（应 `trace_patch`）。  
**禁止**：同一轮既解析 `<ex-trace-keeper>` 又 `trace_patch` 写同一 epoch。

#### 2.3.5 与现网能力的映射

| 今日 | 工具模式 |
|------|----------|
| Together 块整表 JSON | `trace_patch` 字段级；不再要求模型输出标签块 |
| `resolveAfterAssemblePromptsAddition` sample 注入 | 改为 tool 描述 + `trace_read` 结果；或极短 pad（待定） |
| `patch-state` 侧栏编辑 | 保留；与 LLM tool 共用合并函数 |
| `stripBlockTags` / outgoing 剥块 | 工具模式无块则无剥离需求；原始模式不变 |

#### 2.3.6 验收（实现后勾选）

- [x] Agent+工具模式：无 Together 注入；落盘走 live-state → `resolveTurnPluginEntriesFromAssistant`（2026-11-24）；仅本轮成功 `trace_patch`/`trace_init` 才落盘（2026-11-24）  
- [x] `trace_init` 仅空会话成功；有 live / turn snapshot 拒绝  
- [x] `trace_patch` RFC6902 `replace`/`add`/`remove` 单测；整批原子  
- [x] 与 Together **禁双写**（Agent on 时跳过注入与块解析）  
- [x] `phase: write` 已挂 `trace_init` + `trace_patch`（init 仅无数据；与 patch 用途互斥；排序不强制）  
- [x] 本地节点 `trace-keeper.exists`（`nodeTypes` + `runNode`）：`outputs.ok`；配 if/else `prev_node_ok`；**非** LLM tool  
- [x] JSON Pointer 拒 `__proto__` / `prototype` / `constructor`；遍历 `Object.hasOwn`（防原型污染 · 2026-12-09）  
- [x] 同会话 `live-state` 读改写 `withLiveStateLock`（含 read/exists staging · 2026-12-09）  
- [x] `writeLiveStateUnlessAborted`：写后 abort 回滚；无先验则 delete；回滚失败返回 `rollback_failed`；调用方已持锁传 `{ locked: true }`（2026-12-10）  

- [ ] 侧栏在工具模式轮次后刷新的手工验收  
- [ ] Separate 与工具模式交互定案（仍作兜底）

#### 2.3.7 `trace_patch` 入参样例（草案 · RFC6902 子集）

> **非** 侧栏 `patch-state`（今日为整表替换）。LLM tool 用 **ops 列表**，对齐 JSON Patch（[RFC 6902](https://datatracker.ietf.org/doc/html/rfc6902)）子集：仅 **`replace` / `add` / `remove`**（不做 `move` / `copy` / `test`）。  
> 路径为 JSON Pointer（`/` 分段；数组下标为数字段；`/-` = 数组尾部 append）。  
> **禁止**：单次传入整表 `state` 覆盖；单次 ops 过多可截断（实现时定上限，建议 ≤ 32）。  
> **禁止**：Pointer 段为 `__proto__` / `prototype` / `constructor`（返回 `invalid_path`；不得污染 `Object.prototype`）。存在性判断用 `Object.hasOwn`，勿用 `in`。  
> **事务**：建议整批原子——任一条失败则整批不落盘，返回失败 op 下标。  
> **并发**：同 `conversationId` 的 live 读改写经 `withLiveStateLock` 串行；超时/取消后写盘前再查 `signal`；若写已落盘则回滚到写前快照（失败码 `rollback_failed`）。宿主 `raceWithToolTimeout` 在超时后仅再等待有限 settle 窗口供回滚完成。

基线（默认套件 `scene-tracker-default` / `sample-state.json`）：

```json
{
  "scene": { "location": "未知地点", "time": "未知时间", "weather": "未知" },
  "mood": "平静",
  "notes": ""
}
```

一次 tool call 的 `arguments` 示例（改 / 增 / 删同批）：

```json
{
  "ops": [
    { "op": "replace", "path": "/mood", "value": "紧张" },
    { "op": "replace", "path": "/scene/location", "value": "旧码头仓库" },
    { "op": "replace", "path": "/scene/weather", "value": "小雨" },
    { "op": "add", "path": "/flags", "value": { "alarmRaised": true } },
    { "op": "add", "path": "/inventory", "value": ["锈钥匙"] },
    { "op": "add", "path": "/inventory/-", "value": "油灯" },
    { "op": "remove", "path": "/notes" }
  ]
}
```

| op | 含义 | 约束（贴近 RFC6902） |
|----|------|----------------------|
| `replace` | 覆盖**已存在**的 `path` | 目标不存在 → 失败；须带 `value` |
| `add` | 新建成员，或数组 `/-` / 指定下标插入 | 对象上 path 已存在 → 失败（勿当 replace 用）；父级须已存在（故上例先 `add /flags` 整对象，再按需细改） |
| `remove` | 删除 `path` | 不存在 → 失败（整批回滚）；无 `value` |

应用后 state（示意）：

```json
{
  "scene": {
    "location": "旧码头仓库",
    "time": "未知时间",
    "weather": "小雨"
  },
  "mood": "紧张",
  "flags": { "alarmRaised": true },
  "inventory": ["锈钥匙", "油灯"]
}
```

（`notes` 已 `remove`；`flags` / `inventory` 由 `add` 新建。）

**tool 返回（示意）**：

```json
{
  "ok": true,
  "applied": 7,
  "state": { "...": "合并后完整对象（可截断预览）" }
}
```

**manifest 片段（示意）**：

```json
{
  "name": "trace_patch",
  "phase": "write",
  "description": "After the user-visible reply, apply RFC6902-subset ops (replace/add/remove) to the scene tracker. Never replace the whole state object in one shot.",
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "required": ["ops"],
    "properties": {
      "ops": {
        "type": "array",
        "minItems": 1,
        "maxItems": 32,
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": ["op", "path"],
          "properties": {
            "op": { "type": "string", "enum": ["replace", "add", "remove"] },
            "path": {
              "type": "string",
              "description": "JSON Pointer, e.g. /scene/location or /inventory/-"
            },
            "value": {}
          }
        }
      }
    }
  },
  "permissions": ["conversation.read", "turn.plugins.write"]
}
```

与人机 `patch-state`：侧栏仍可整表编辑；LLM 路径只走 ops。两者最终都写入同一 `payload.state`。

---

## 3. 输出块与正则

| 项 | 值 |
|----|-----|
| 标签名 | **`<ex-trace-keeper>…</ex-trace-keeper>`** |
| 块内 | **纯 JSON**（与 **sampleState** 同形；**不**外包 `{ "data": … }`） |
| 默认 regex seed | `phases: ["outgoing","persist","display"]`，`skipLastNTurns: 3`，`replacement: ""`（见 `DOC/devNotes/24` §2；标签名与通用 `ex-tracker` 示例区分，迹录专用规则由插件或文档约定 id/label） |

---

## 4. 数据模型

### 4.1 权威 state

| 存储 | 内容 |
|------|------|
| `turn.plugins[]` | 每轮 / 每 swipe 快照：`payload.state`（JSON）、`payload.epoch`、`payload.receiveId?` |
| `index.json` → `pluginSettings.trace-keeper` | `trackerEpoch`、套件选择、`bundleOverride` 等 |
| **不**使用 lore sidecar | 注入仅 `afterAssemblePrompts` system |

**Handlebars 上下文**（引擎固定，用户 template 使用）：

```ts
{
  data: state,              // 解析后的 JSON 对象
  meta: {
    mode: 'live' | 'pinned',
    turnOrdinal?: number,
    segmentIndex?: number,       // 群聊 segment；单 bot 恒为 0
    receiveId?: string,          // 当前 viewing segment 的 active receive
    speakerCharacterId?: string, // 群聊发言角色 id
    epoch: number,
  },
}
```

### 4.2 `trackerEpoch` 与换主角色

- **触发**：`characterIds[0]` 变化（`PATCH` 会话绑定）。
- **行为**：`trackerEpoch++`；live state 回 **sampleState 默认**；从新主卡 `extensions` 重新 resolve **TraceBundle**。
- **历史** `turn.plugins` **保留**；仅 `payload.epoch === trackerEpoch` 参与 live 视图与 Together 注入。
- **无二次确认**（产品定案：换主卡即重置 state）。

### 4.3 Swipe 与侧栏视图

- 每个 `receive` Together 解析成功写独立 payload（含 **`receiveId`**）。
- **live**：**仅最后一轮**、该轮 **active segment** 的 **`activeReceiveIndex`** 对应 snapshot（不向前回溯）；无 snapshot 时 **空态 + 原因文案**（仅最后一轮可读 assistant 诊断）+ Separate 按钮；**不用 sampleState 占位**。
- **pinned**：固定 `(turnOrdinal, segmentIndex)`；无 snapshot 时 **统一「该轮暂无数据」**（不展示解析细节）；**不**回退 live；角色行按钮仍 filled、可点。pinned 在最后一轮且无 snapshot 时与 live 相同诊断 + Separate。
- **live tail 自动取消 pinned**（2026-07-08）：同会话内 live 尾端前进（新 turn、同 turn 新 segment、末段 regenerate 导致 receive 指纹变化）时，**自动** `clearPinnedView` 并刷新槽位，侧栏回到 live；**仅** swipe 历史轮或编辑旧轮、尾端未变时 **保留** pinned。
- 展示 **只读** `turn.plugins[]` 渲染 snapshot；**不**用 assistant 作 state fallback。空态时 **仅最后一轮** 可读 active receive 正文做 **diagnose-only**（与落盘解析同源）。

### 4.4 侧栏空态原因（2026-06）

| 条件 | 文案类型 | Separate |
|------|----------|----------|
| 无轮次 | 空会话 | ❌ |
| 查看 **非最后一轮** 且无 snapshot | 统一「该轮暂无数据」 | ❌ |
| **最后一轮** 无 snapshot，且 **主对话正在生成**（`loading` / `regeneratingTurnOrdinal`） | **等待态**（`awaiting_reply`）：沙漏 `mdi-timer-sand` +「正在等待模型返回 tracker…」；**不**显示「未返回块」；**无** Separate | ❌ |
| **最后一轮** 无 snapshot（生成已结束） | 未返回块 / 空块 / JSON 解析失败 / 未落盘 / 格式无效 | ✅ |
| 有 snapshot 但 template 渲染失败 | 模板渲染失败（可附 detail） | ✅ |

`sampleState` **不**参与侧栏占位，仅用于 system 注入与设置页。

---

## 5. TraceBundle（用户可自定义套件）

用户可自定义 **sampleState、template、stylesheet**；插件内置 **仅默认样例**（来源于 WTracker 风格 scene tracker，非硬编码字段）。

**v1 定案（2026-06-14）**：**仅 JSON 样例**引导模型与 UI；**不**要求用户编写 JSON Schema（Companion 式样例注入，非 WTracker 式 schema 注入）。解析后 `JSON.parse` + 弱校验（根为 object、可选体积上限）；**不做 Ajv**。JSON Schema 列为 **后期可选**扩展。LLM 块路径另见上节 **jsonrepair 一次**；样例 / 人机编辑仍严格 `JSON.parse`。

### 5.1 套件结构

```ts
interface TraceBundle {
  id: string
  label: string
  sampleState: object      // 结构契约 + few-shot + 空会话默认；**v1 唯一结构源**
  template: string         // Handlebars HTML 片段（非整页）
  stylesheet: string       // CSS；建议根选择器 .trace-keeper-panel
  // schema?: object      // 后期可选：校验 / Separate API；v1 不实现
}
```

### 5.2 存储层级与优先级

```text
① 用户套件库
   data/plugins/trace-keeper/{userId}/settings.json
     bundles: Record<string, TraceBundle>
     activeBundleId?: string

② 角色卡（主角色 characterIds[0]）
   card.extensions.arousalPub.traceKeeper: {
     bundleId?: string
     bundle?: TraceBundle    // 整包嵌入（导入卡时带走）
   }

③ 会话
   pluginSettings.trace-keeper: {
     bundleId?: string
     bundleOverride?: Partial<TraceBundle>
     trackerEpoch: number
   }
```

**resolve 顺序**（字段级 merge）：

```text
会话 bundleOverride → 会话 bundleId → 主卡 extensions.traceKeeper
  → 用户 activeBundleId → 插件内置 default bundle
```

**种子**：仅 **新用户** `seedNewUserDefaultFiles` 可写入默认套件 `scene-tracker-default`（含 **sampleState** / template / stylesheet）；**禁止**对已有用户启动补写（见 workspace 种子规则）。

### 5.3 模板与交互

- 用户 template 可含 **`input`、`button`、`textarea`、`radio` tab** 等；不限于 `details/summary`。
- 插件 **不提供**用户自定义 Handlebars helper（防任意 JS）；仅内置 helper（如 `eq`、`json`）。
- 手改：`data-plugin-field` 点路径写回 `state`；宿主 **`interactive: true`** 消毒档 + 事件委托（§7）。
- 全量 `setHtml` 会丢焦点：轻量编辑宜 **委托更新 viewModel** 或 debounce 后局部更新；切 Tab / 切轮再整页渲染。

### 5.4 模型提示（v1：仅样例 JSON）

`afterAssemblePrompts` 从 **当前 resolve 的 bundle** 读取：

1. 输出格式（必须用 `<ex-trace-keeper>` 包裹纯 JSON）
2. 当前 **live state**（epoch 匹配；有则给）
3. **`sampleState`** — 结构参考（并写明：**按此结构更新当前场景，勿照抄样例数值**）

**不**向主对话注入 JSON Schema 全文。用户改字段时同步改 **sampleState + template** 即可；**template 只影响侧栏展示**。

**Separate** 补枪：经 **`completeWithContext`** 拼 prompt（见 §2.2）；`responseFormat: 'json_object'`，**不**绑 schema。

---

## 6. UI

### 6.1 左侧 rail（宿主 `host.ui.panel`）

```text
┌─────────────────────────────────────┐
│ [隐藏] [迹录] […预留插件 Tab…]       │  ← 顶栏：隐藏 + 插件图标切 Tab（主色浅底）
├─────────────────────────────────────┤
│  Handlebars 渲染 + 用户 stylesheet   │
│  （宿主 DOMPurify pluginPanel 档）   │
└─────────────────────────────────────┘
```

| 控件 | 行为 |
|------|------|
| **隐藏按钮** | 隐藏当前 rail 宿主内容（列仍占位；与「按轮 pinned 查看」是不同语义） |
| **插件 Tab** | `placement: 'leftRail'` 下多插件共用；`activeTab` 切换 |
| **固定入口** | 顶栏/页脚 **Trace Keeper** 按钮 → 显示 left rail 并聚焦 `trace-keeper` tab |

宿主占位：`App.vue` 左 rail 列；无可用内容时宿主壳显示 **`app.pluginRailUnavailable`**（见 **`DOC/devNotes/31`** §4.4）。

**等待回复 UI（2026-06）**：`session.loading` 或 `regeneratingTurnOrdinal` 时，最后一轮无 snapshot 显示 **`.tk-pending`**：上方 **`mdi-timer-sand`**（3rem），`tk-hourglass-flip` 动画（30% 转 180° · 20% 停 · 30% 再转 180° · 20% 停 · `ease-in-out` · 2.4s 循环）；下方小字 `panelEmptyAwaitingReply`。底部 action 栏 Separate **禁用**。依赖宿主 **`host.lifecycle.onGeneratingChanged`**。

面板底部操作图标使用 **MDI class**（`mdi-pencil-outline` / `mdi-refresh`），非内联 SVG。

### 6.2 每轮按钮

- **Slot**：`assistant-turn`（`registerSlotButton`；`order: -100`，位于助手角色行 `charName | plugins | meta | indicators` 的 plugin 区；仅图标）。
- **无数据且未 pinned 该 segment**：disabled + tooltip「本轮无 tracker」。
- **pinned 该 segment 但无 snapshot**：**可点**；tooltip「固定查看：本轮无 tracker 数据」；drawer 显示空态文案。
- **有 snapshot 或 pinned**：点击 → 切换 pinned `(turnOrdinal, segmentIndex)` + 打开 drawer；pinned segment **filled**。
- **live 默认**：最后一轮 active segment 的 snapshot；无则 **空态**（原因见 §4.4）+ Separate（仅 viewing 为最后一轮）。
- **侧栏 segment 导航**（群聊 pinned）：面板 action `segment-prev` / `segment-next` 在同 turn 内切换 pinned segment。

### 6.3 设置页

- **套件库**：CRUD；编辑 **sampleState / template / stylesheet**（三个大文本；v1 无 schema 编辑器）。
- **conversationSettingsSchema**（可选）：本会话 `bundleId`、覆盖项（见 `DOC/devNotes/21`）。
- 角色库（后期）：绑定 `bundleId` 或嵌入 bundle。

### 6.4 后期（非 v1）

- 最近 **X 轮**数值字段折线图（`sampleState` 内约定数值路径或用户配置）；数据来自 `turn.plugins` 历史。
- **JSON Schema** 可选字段 + Ajv 校验（非 v1）。

---

## 7. 宿主 API（已实现）

命名空间 **`host.ui.panel`**。宿主组件 **`PluginRailHost`**（`App.vue` 左/右 rail）。

```ts
// 注册
host.ui.panel.register({
  placement: 'leftRail',
  pluginId: 'trace-keeper',
  tabIcon: 'mdi-…',
  tabLabelKey: host.pluginKey('tabLabel'),
  interactive: true,   // 迹录：允许 input/button 等 + 事件委托
})

// 内容（插件 Handlebars 后调用）
host.ui.panel.setHtml(
  'leftRail',
  'trace-keeper',
  html: string,
  opts?: { revision?: number },
)

host.ui.panel.setHidden('leftRail', boolean)
host.ui.panel.open('leftRail', 'trace-keeper'?)

// 交互（注册一次）
host.ui.panel.onPanelEvent('leftRail', 'trace-keeper', {
  onInput?: (e: { field: string; value: unknown }) => void,
  onAction?: (e: { action: string; … }) => void,
})
```

**消毒**：`pluginPanel` profile（独立于聊天富文本）；`interactive: true` 时允许 `input`（type 白名单）、`button[type=button]`、`label`、`textarea` 等；禁止 `on*`、`form action`、`javascript:`。插件 **不得**绕过宿主直接 `innerHTML`。

**第三种 UI 通道**（与 `registerSlotButton`、`registerFormDialog` 并列）：**HTML 面板注入**。

---

## 8. Server 插件（已实现）

| Hook / 路由 | 用途 |
|-------------|------|
| `resolveAfterAssemblePromptsAddition` | Together：注入 tracker system（格式说明 + sample） |
| `resolveTurnPluginEntriesFromAssistant` | Together：从 assistant 解析 → 落盘条目 |
| `formatPluginContextBlocks(resolved, ctx)` | Separate：`completeWithContext` 步骤 1 后 → `<dialogue>` 块 |
| `regenerateSeparateState` | Separate 补生成（路由 `regenerate-separate` → `completeWithContext`） |
| `patchTraceKeeperState` | 手动编辑 state（由路由 `patch-state` 调用） |
| `POST …/regenerate-separate` | Web 侧栏触发；需 `plugin.complete` + `conversation.read` |
| `POST …/patch-state` | Web 侧栏 JSON 编辑保存；需 `turn.plugins.write` + `conversation.read`。编辑 UI：宿主 FormDialog 字段 `type: 'json'`（`vanilla-jsoneditor`）+ 弹窗高度 `80vh`（宽度默认 clamp） |
| `permissions` | `conversation.read`、`turn.read`、`turn.plugins.write`、`plugin.complete` |

**两条写回路径均为双写**（`turn.plugins[]` + `receive.content`）：

| 操作 | `turn.plugins[]` | active receive 正文 |
|------|------------------|---------------------|
| Together 落盘（`resolveTurnPluginEntriesFromAssistant`） | ✅ 写入 | repair 成功或需 canonical 时改写 `<ex-trace-keeper>` 块，与快照一致 |
| Separate 补生成（`regenerate-separate`） | ✅ 写入 | ✅ 重写 `<ex-trace-keeper>` 块 |
| 侧栏 JSON 编辑（`patch-state`） | ✅ 写入 | ✅ 重写 `<ex-trace-keeper>` 块 |

**宿主**：`loadEnabledServerPlugins` 在同一次组装内 **只加载一次**（`assembleRuntime` + `additionCache` 共享）。插件注入 token 写入 **`assembly.plugins`**（审计 Tab，见 `DOC/devNotes/24` §3.2）。

换主角色 **`trackerEpoch++`**：`PATCH` 会话 `characterIds[0]` 变化时服务端写入（`server/src/index.ts`）。

---

## 9. 插件包结构（仓库）

```text
plugins/trace-keeper/
  manifest.json
  locales/{en,zh}.json
  settings.json
  bundles/scene-tracker-default/
  src/
    index.ts                 # Web：panel、turn 按钮、Separate 客户端
    prepare-context.ts       # Separate 块 spec 编排
    trace-state-resolve.ts   # plugins[] 解析；live 仅最后一轮
    tracker-prompt.ts
    shared/
      trace-keeper-context-blocks.ts
      separate-prompt-layout.ts   # TRACE_KEEPER_SEPARATE_LAYOUT
    server/
      index.ts
      complete-context-hooks.ts
      separate-regenerate.ts
  build.mjs → dist/web.mjs + dist/server.mjs（dist 不入库）
```

登记于 **`plugins/bundled-registry.json`**；`npm run build` / sync 见 `plugins/README.md`。测试：`src/**/*.test.ts` + `server/src/plugin-bundled-dist.test.ts`（须先有本地 dist，`check:ci` / `build:plugins` 会生成）。

---

## 10. 与正则 / 审计

- 剥块规则见 §3；近 `skipLastNTurns` 轮保留块供模型续写，更早轮 outgoing/persist 剥除。
- **群聊多 segment（2026-07-08）**：`formatSummarizeTranscript` / Separate `conversation.transcript` 按 segment 展开 assistant 行；`stripBlockTagsOnToTurnSegmentIndex` 仅剥目标 segment；`resolveLiveTraceStates` 同 turn 各 segment 独立条目。侧栏 pinned `(turnOrdinal, segmentIndex)` / patch / Separate / live tail 取消 pin 见 [`DOC/devNotes/44`](44-turn-segment-only-storage.md) · [`DOC/devNotes/04`](04-TODO.md) §已归档。
- 审计中合法 XML 转义见 `DOC/devNotes/24` §2.3（与标签名无关的通用说明）。

---

## 11. 验收要点

- [x] Together 默认；`<ex-trace-keeper>` 解析落 `turn.plugins`
- [x] **不**写 lore；仅 system 注入
- [x] 用户可编辑 **sampleState / template / stylesheet**；默认样例可渲染侧栏
- [x] `host.ui.panel` 消毒 + `interactive` 委托
- [x] 左 rail 隐藏按钮 + Tab
- [x] live / pinned `(turnOrdinal, segmentIndex)`；同会话新回复 live tail 自动取消 pinned；swipe `receiveId` 多 snapshot；无 snapshot 空态 + 原因（§4.4）
- [x] Separate 补生成（侧栏 + API）
- [x] 组装审计 `assembly.plugins`（插件注入 token 预留）
- [x] 侧栏 JSON 编辑写回（`patch-state` + 编辑按钮）
- [x] **全局 settings 缓存**（`DOC/devNotes/32` · `a7ca4ea`）：Pinia store + `onUserSettingsChanged`；`refreshPanel` 不再重复 GET
- [ ] 顶栏/页脚独立「打开迹录」入口（可选）
- [ ] JSON Schema / Ajv（后期）

---

## 12. 参考样例（非仓库路径）

开发用 WTracker 风格样例（用户本地）：`index.html`（Handlebars + CSS + `testData`）。迁入 `bundles/scene-tracker-default/` 时：

- `sampleState` ← 原 `testData.data`（**v1 不用** `wt json tmpl.json` Schema 文件）  
- `template` ← `#wtracker-template` 片段  
- `stylesheet` ← 原 `<style>`（建议根 class 改为 `.trace-keeper-panel`）
