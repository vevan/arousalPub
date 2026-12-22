import type { ChatMessage } from '../assemble-prompts.js'
import type {
  RegexApplyContext,
  RegexPhase,
  RegexRuleSummary,
} from '../regex-rules-types.js'
import type { PromptMacroContext } from '../prompt-macros/types.js'
import type { ChatPluginsBody, TurnPluginEntry } from '../plugin-types.js'

export interface PluginRegistryEntry {
  id: string
  enabled: boolean
  order: number
}

export interface PluginRegistryDocument {
  version: number
  plugins: PluginRegistryEntry[]
}

export type PluginSettingsFieldType =
  | 'boolean'
  | 'integer'
  | 'number'
  | 'string'
  | 'text'
  | 'enum'
  | 'fileAsset'
  | 'bundledAssetPreview'
  | 'heading'
  | 'apiPreset'
  | 'lorebook'
  | 'objectList'
  | 'checkboxGroup'

export type PluginSettingsOptionsSource = 'regex-rules'

export interface PluginSettingsOptionsFilter {
  enabled?: boolean
  phases?: string[]
}

export interface PluginSettingsCheckboxOption {
  value: string
  label?: string
  labelKey?: string
}

export type PluginSettingsItemFieldType =
  | 'boolean'
  | 'integer'
  | 'number'
  | 'string'
  | 'text'
  | 'enum'

export interface PluginSettingsItemFieldSchema {
  key: string
  type: PluginSettingsItemFieldType
  labelKey: string
  descriptionKey?: string
  default?: unknown
  min?: number
  max?: number
  maxLength?: number
  enum?: string[]
  required?: boolean
  defaultKey?: string
  widget?: 'promptTemplate' | 'jsonSampleState'
}

export interface PluginSettingsInheritTriModeSheetListConfig {
  globalListFieldKey: string
  globalEnabledFieldKey?: string
  labelKey: string
  emptyLabelKey?: string
}

export interface PluginSettingsBundleSelectConfig {
  listFieldKey: string
  builtinValue?: string
  builtinLabelKey?: string
  inheritOption?: boolean
  inheritLabelKey?: string
}

export interface PluginSettingsFieldSchema {
  key: string
  type: PluginSettingsFieldType
  labelKey: string
  descriptionKey?: string
  default?: unknown
  min?: number
  max?: number
  maxLength?: number
  enum?: string[]
  accept?: string[]
  purpose?: string
  /** bundledAssetPreview：插件包内相对路径 */
  assetPath?: string
  visibleWhen?: { field: string; equals: unknown }
  /** 表单控件：`slider` 用于 number/integer；`promptTemplate` 用于带恢复默认的 text */
  widget?: 'slider' | 'promptTemplate' | 'bundleSelect' | 'inheritTriMode' | 'inheritTriModeSheetList'
  step?: number
  required?: boolean
  defaultKey?: string
  itemFields?: PluginSettingsItemFieldSchema[]
  /** 会话 schema：清空表单项时 PATCH null，继承全局 settings.json */
  conversationInherit?: boolean
  /** 与全局 settings 键名对应，用于 inherit hint */
  inheritFromGlobalKey?: string
  bundleSelect?: PluginSettingsBundleSelectConfig
  inheritTriModeSheetList?: PluginSettingsInheritTriModeSheetListConfig
  objectListValidation?: 'bundleList'
  validateSampleStateWhen?: string
  reservedObjectListIds?: string[]
  companionPanel?: string
  options?: PluginSettingsCheckboxOption[]
  optionsSource?: PluginSettingsOptionsSource
  optionsFilter?: PluginSettingsOptionsFilter
  collapsible?: boolean
  panelFieldKeys?: string[]
}

export interface PluginSettingsSchema {
  version: number
  fields: PluginSettingsFieldSchema[]
  dialogMaxWidth?: number
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  permissions?: string[]
  hooks?: string[]
  memory?: {
    stripBlockTags?: string[]
  }
  ui?: {
    slots?: Array<{ name: string; entry?: string }>
    /** 路由键（如 `chat`）；宿主在匹配页 eager 加载 web.mjs */
    eagerOnRoutes?: string[]
  }
  connection?: { policy?: string }
  settingsSchema?: PluginSettingsSchema
  conversationSettingsSchema?: PluginSettingsSchema
  turnPlugins?: {
    mergeMode?: 'replace-by-plugin-id' | 'receive-scoped'
    receiveIdKey?: string
  }
  /** post-user 组装注入槽位 injectionOrder（键名插件自定；宿主透传 hook ctx） */
  assembleInjection?: {
    slots?: Record<string, number>
    /** settingsSchema 字段 key → assembleInjection.slots 键 */
    slotSettingsKeys?: Record<string, string>
  }
  serverActions?: Array<{
    name: string
    permissions: string[]
  }>
  /**
   * LLM 可调用 tools（DOC/53）：与 serverActions 分立。
   * name 全局唯一；permissions 须 ⊆ manifest.permissions。
   * phase：读→正文→写（53 §16）；缺省视为 read 侧（未提交 prose 时 tool 可 clear 主泡）。
   */
  tools?: Array<{
    name: string
    /** 给模型的工具说明（英文技术向）；UI 勿直接展示 */
    description?: string
    /** 插件 locales 键：设置页/画布人机标题 */
    uiTitleKey?: string
    /** 插件 locales 键：设置页人机简介 */
    uiDescriptionKey?: string
    parameters?: Record<string, unknown>
    permissions: string[]
    phase?: 'read' | 'write'
    /**
     * 本轮成功调用上限（1..32）。
     * 缺省：read/未标注 = 1；write = 不限。
     */
    maxCallsPerTurn?: number
  }>
  /**
   * 图节点类型（DOC/53 §6.3）：本地 runNode，不对 LLM 暴露为 tools。
   * type 在启用插件间建议全局唯一（可用 pluginId 前缀）。
   */
  nodeTypes?: Array<{
    type: string
    version?: number
    /** 回退标题（无 titleKey 时）；优先 titleKey → 插件 locales */
    title?: string
    titleKey?: string
    /** 回退说明；优先 descriptionKey → 插件 locales（给人看，非模型） */
    description?: string
    descriptionKey?: string
    permissions: string[]
    inputs?: Array<{ name: string; valueType?: string }>
    outputs?: Array<{ name: string; valueType?: string }>
  }>
  lifecycle?: Partial<Record<'onCharacterPrimaryChanged', boolean>>
}

export interface PluginCompleteDraftMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface PluginDataApi {
  /**
   * 列出插件数据目录下指定 scope 的**单层**文件名（相对名，不含路径）。
   * 需 manifest 权限 `plugin.data`。目录不存在时返回空数组。
   */
  list(scope: 'global' | 'conversation', conversationId?: string): Promise<string[]>
  /**
   * 读取插件数据文件内容。
   * relPath 为 scope 根下的**单层文件名**（如 `"notes.json"`；禁止 `/`、`..`）。
   * 文件不存在时返回 null。
   */
  read(scope: 'global' | 'conversation', relPath: string, conversationId?: string): Promise<string | null>
  /**
   * 写入插件数据文件（目录自动创建，文件不存在时新建）。
   * 单文件上限 30 MiB（UTF-8）；超限抛 `plugin_data_too_large`（413）。
   * 同 scope 下 list/read/write/delete 经宿主串行队列；write 为 tmp+rename 原子落盘。
   */
  write(scope: 'global' | 'conversation', relPath: string, content: string, conversationId?: string): Promise<void>
  /**
   * 删除插件数据文件，文件不存在时静默忽略。
   */
  delete(scope: 'global' | 'conversation', relPath: string, conversationId?: string): Promise<void>
}

export interface PluginServerHostApi {
  applyPromptMacroPipeline: (
    text: string,
    macroContext: PromptMacroContext,
  ) => string
  getUserPluginSettings: (
    pluginId: string,
  ) => Promise<Record<string, unknown>>
  runPluginComplete: (req: {
    apiConfigId?: string
    conversationId?: string
    messages: PluginCompleteDraftMessage[]
    modelOverride?: string
    responseFormat?: 'json_object' | 'text'
    fallbackToGlobalDefault?: boolean
    captureDebug?: boolean
  }) => Promise<
    | { ok: true; content: string; usage?: { promptTokens?: number; completionTokens?: number }; latencyMs: number; debug?: import('../plugin-complete.js').PluginCompleteDebugCapture }
    | { ok: false; code: string; status?: number; detail?: string; debug?: import('../plugin-complete.js').PluginCompleteDebugCapture }
  >
  runPluginCompletePreflight: (req: {
    apiConfigId?: string
    conversationId?: string
    messages: PluginCompleteDraftMessage[]
  }) => Promise<{
    ok: boolean
    promptTokens: number
    budget: number
    contextLength: number | null
    code?: string
  }>
  runPluginMacroExpand: (req: {
    text: string
    conversationId?: string
    apiConfigId?: string
    toTurn?: number
    persistVars?: boolean
  }) => Promise<string>
  getConversationPluginSettings: (
    conversationId: string,
    pluginId: string,
  ) => Promise<Record<string, unknown>>
  /**
   * 会话 Agent 模式（宿主 conversation.index.agentMode）。
   * 插件可用其切换「原始 Together」vs「工具」路径；非某一插件产品字段。
   */
  getConversationAgentMode: (
    conversationId: string,
  ) => Promise<'on' | 'off'>
  readConversationTurnsTail: (
    conversationId: string,
    limit?: number,
  ) => Promise<
    {
      turnOrdinal: number
      userText: string
      plugins: unknown[]
      segments: {
        id: string
        speakerCharacterId: string
        receives: { id: string; content: string }[]
        activeReceiveIndex: number
      }[]
      activeSegmentIndex: number
    }[]
  >
  readConversationTurnAtOrdinal: (
    conversationId: string,
    turnOrdinal: number,
  ) => Promise<{
    turnOrdinal: number
    userText: string
    plugins: unknown[]
    segments: {
      id: string
      speakerCharacterId: string
      receives: { id: string; content: string }[]
      activeReceiveIndex: number
    }[]
    activeSegmentIndex: number
  } | null>
  readPluginPackageText: (
    pluginId: string,
    relPath: string,
  ) => Promise<string | null>
  /** DOC/devNotes/39 · 插件二次 LLM 一键管线（Server 侧） */
  completeWithContext: (
    req: import('../shared/plugin-context-blocks.js').CompleteWithContextRequest,
  ) => Promise<import('../shared/plugin-context-blocks.js').CompleteWithContextResult>
  regex: {
    listRules: (opts?: { phases?: RegexPhase[] }) => Promise<RegexRuleSummary[]>
    applyText: (
      text: string,
      ruleIds: string[] | 'all',
      ctx: RegexApplyContext,
    ) => Promise<string>
    applyMessages: (
      messages: ChatMessage[],
      ruleIds: string[] | 'all',
      ctx: {
        phase: RegexPhase
        tailOrdinal: number
        turnOrdinalByIndex?: (
          index: number,
          msg: ChatMessage,
        ) => number | undefined
      },
    ) => Promise<ChatMessage[]>
  }
  /** 插件数据文件读写；需 manifest 权限 `plugin.data`。宿主负责路径隔离（单层文件名）、30 MiB 上限、scope 串行与原子写。 */
  pluginData: PluginDataApi
}

export interface PluginParseCompleteDraftContext {
  pluginId: string
  conversationId: string
  /** 解析后填入；插件 hook 内 complete/preflight 可省略 apiConfigId */
  apiConfigId?: string
  kind: string
  /** 解析 completeWithContext 出站 JSON 为 draft */
  systemReferenceContext?: string
  userContent?: string
  systemPromptTemplate?: string
  /** request.draft 去掉 kind 后的 opaque 字段；语义由插件解释 */
  params: Record<string, unknown>
  /** complete 请求 pluginSettings 原样透传；语义由插件解释 */
  pluginSettings?: Record<string, unknown>
}

export interface PluginParseCompleteDraftResult {
  draft: Record<string, unknown>
  usage?: { promptTokens?: number; completionTokens?: number }
  latencyMs?: number
}

export interface AfterAssemblePromptsPluginContext {
  pluginId: string
  messages: ChatMessage[]
  macroContext: PromptMacroContext
  plugins?: ChatPluginsBody | null
  /** manifest `assembleInjection.slots` + 用户偏好后的有效槽位（DOC/devNotes/38 §3.2 可配置化） */
  injectionOrderSlots?: Record<string, number>
}

export interface LoadedServerPlugin {
  id: string
  order: number
  module: PluginServerModule
}

export interface ResolveTurnPluginEntriesFromAssistantContext {
  assistantContent: string
  plugins?: ChatPluginsBody | null
  conversationId?: string
  /**
   * Agent 本轮实际成功调用的 tool 名（宿主 generic）。
   * 传入时（含空数组）插件可据此决定是否从 live staging 落盘。
   */
  agentCalledToolNames?: string[]
  /**
   * PATCH / 编辑：按 receive 正文同步 turn.plugins 时为 true。
   * 插件可返回 `null` 表示跳过（保留既有 receive 快照）；`[]` 表示清除该 receive 下本插件条目。
   * 不得在此路径用 live staging 覆盖各 swipe。
   */
  receiveContentSync?: boolean
}

export interface PluginServerActionTurnMerge {
  turnOrdinal: number
  receiveId: string
  assistantContent: string
  entry: TurnPluginEntry
}

export type PluginServerActionResult =
  | ({
      ok: true
      turnMerge?: PluginServerActionTurnMerge
    } & Record<string, unknown>)
  | { ok: false; code: string; status?: number; debug?: unknown }

export interface PluginServerModule {
  afterAssemblePrompts?: (
    ctx: AfterAssemblePromptsPluginContext,
    api: PluginServerHostApi,
  ) => ChatMessage[] | Promise<ChatMessage[]>
  /** 预估追加 messages（用于 token 预算预留；不可被 budget trim 裁切） */
  resolveAfterAssemblePromptsAddition?: (
    ctx: Omit<AfterAssemblePromptsPluginContext, 'messages'>,
    api: PluginServerHostApi,
  ) =>
    | ChatMessage[]
    | import('../shared/plugin-prompt-injection.js').PluginPromptInjection[]
    | null
    | Promise<
        | ChatMessage[]
        | import('../shared/plugin-prompt-injection.js').PluginPromptInjection[]
        | null
      >
  resolveTurnPluginEntries?: (
    plugins: ChatPluginsBody | null | undefined,
    api: PluginServerHostApi,
  ) => TurnPluginEntry[] | Promise<TurnPluginEntry[]>
  resolveTurnPluginEntriesFromAssistant?: (
    ctx: ResolveTurnPluginEntriesFromAssistantContext,
    api: PluginServerHostApi,
  ) =>
    | TurnPluginEntry[]
    | null
    | {
        entries: TurnPluginEntry[] | null
        /** 插件改写后的 assistant 正文；缺省表示不改 */
        assistantContent?: string
      }
    | Promise<
        | TurnPluginEntry[]
        | null
        | {
            entries: TurnPluginEntry[] | null
            assistantContent?: string
          }
      >
  /** DOC/devNotes/39 · completeWithContext 步骤 1 后格式化 blocks（插件 hook） */
  formatPluginContextBlocks?: (
    resolved: import('../shared/plugin-context-blocks.js').PluginContextBlocksSuccess,
    ctx: { anchorToTurn: number },
  ) => Record<string, string> | Promise<Record<string, string>>
  /** DOC/devNotes/39 · completeWithContext 出站后解析 draft */
  parseCompleteDraftContent?: (
    ctx: PluginParseCompleteDraftContext,
    content: string,
    api: PluginServerHostApi,
  ) => PluginParseCompleteDraftResult | Promise<PluginParseCompleteDraftResult>
  /** manifest.serverActions 声明的自定义动作 */
  runPluginAction?: (
    action: string,
    body: Record<string, unknown>,
    api: PluginServerHostApi,
  ) => Promise<PluginServerActionResult>
  /**
   * manifest.tools 声明的 LLM 工具（DOC/53 · 与 runPluginAction 分立）。
   * body.arguments 为 JSON 字符串；conversationId / signal 可选。
   * 宿主超时或用户取消时会 abort signal；插件应协作停止。
   */
  runTool?: (
    name: string,
    body: {
      arguments: string
      conversationId?: string
      signal?: AbortSignal
      /** 本轮 Agent 运行 id（滑动/重试隔离 staging） */
      agentRunId?: string
      /** 再生：live 基线只取 ordinal < 此值的 turn */
      baselineTurnOrdinalExclusive?: number
    },
    api: PluginServerHostApi,
  ) => Promise<
    | { ok: true; content: string }
    | { ok: false; code: string; detail?: string }
  >
  /**
   * manifest.nodeTypes 本地节点（DOC/53 §6.3 · 非 LLM）。
   * 约定 outputs.ok?: boolean 供 if/else prev_node_ok 使用。
   */
  runNode?: (
    type: string,
    body: {
      inputs?: Record<string, unknown>
      params?: Record<string, unknown>
      conversationId?: string
      signal?: AbortSignal
      agentRunId?: string
      baselineTurnOrdinalExclusive?: number
    },
    api: PluginServerHostApi,
  ) => Promise<
    | { ok: true; outputs: Record<string, unknown> }
    | { ok: false; code: string; detail?: string }
  >
  /** 落盘响应附加字段（键由插件自定，宿主 opaque 合并） */
  resolveConversationPersistExtras?: (
    ctx: { conversationIndex: import('../chat-storage.js').ConversationIndex },
    api: PluginServerHostApi,
  ) => Promise<Record<string, unknown> | void>
  onCharacterPrimaryChanged?: (
    ctx: {
      conversationId: string
      conversationIndex: import('../chat-storage.js').ConversationIndex
    },
    api: PluginServerHostApi,
  ) => Promise<{ pluginSettings?: Record<string, unknown> } | void>
}

export interface PluginRegistryPublicEntry {
  id: string
  name: string
  version: string
  order: number
  slots: string[]
  webEntry: string | null
  permissions?: string[]
  eagerOnRoutes?: string[]
}

export interface PluginManageEntry {
  id: string
  name: string
  version: string
  enabled: boolean
  order: number
  hooks: string[]
  slots: string[]
  permissions?: string[]
  settingsSchema: PluginSettingsSchema | null
  hasSettings: boolean
  conversationSettingsSchema: PluginSettingsSchema | null
  hasConversationSettings: boolean
}
