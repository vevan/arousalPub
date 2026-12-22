import type { ComposerRef, useChatSession } from '@/composables/useChatSession'
import type { ChatTurnItem } from '@/types/chat-turn'
import type {
  RegexApplyContext,
  RegexPhase,
  RegexRuleSummary,
} from '@/types/regex-rules'
import type { ConversationBatchContext } from '@/plugins/conversation-host'
import type { ConversationChatRequestPlugins } from '@/utils/chat-api'
import type {
  AssemblePluginPromptRequest,
  AssemblePluginPromptSuccess,
  CompleteWithContextRequest,
  CompleteWithContextSuccess,
  ContextBlockSpec,
  PluginContextBlocksSuccess,
} from '@/shared/plugin-context-blocks'
import type { NotificationAction } from '@/utils/notification-storage'

export type ChatSession = ReturnType<typeof useChatSession>

export interface PluginSlotContext {
  turn?: ChatTurnItem
  listIndex?: number
  /** 群聊 assistant segment 索引（assistant-turn / assistant-turn-footer 等） */
  segmentIndex?: number
}

export interface PluginSlotMenuItemDef {
  id: string
  labelKey: string | ((ctx: PluginSlotContext) => string)
  icon?: string | ((ctx: PluginSlotContext) => string)
  filled?: boolean | ((ctx: PluginSlotContext) => boolean)
  when?: (ctx: PluginSlotContext) => boolean
  disabled?: (ctx: PluginSlotContext) => boolean
  onClick: (ctx: PluginSlotContext) => void
}

export interface PluginSlotButtonDef {
  id: string
  /** 宿主注入：注册该按钮的插件 id，用于按 registry order 排序 */
  pluginId?: string
  /** 同 slot、同插件内顺序；未设时按 `registerSlotButton` 注册先后 */
  order?: number
  icon: string | ((ctx: PluginSlotContext) => string)
  tooltipKey: string | ((ctx: PluginSlotContext) => string)
  filled?: boolean | ((ctx: PluginSlotContext) => boolean)
  /** 追加到宿主 `.plugin-slot` 的 class（空格分隔）；插件样式建议带插件前缀并通过 `registerStyles` 注入 */
  class?: string | ((ctx: PluginSlotContext) => string)
  /** `v-icon` 字号（px）；默认 13 */
  iconSize?: number | ((ctx: PluginSlotContext) => number)
  when?: (ctx: PluginSlotContext) => boolean
  disabled?: (ctx: PluginSlotContext) => boolean
  /** 平铺按钮；与 menu 二选一 */
  onClick?: (ctx: PluginSlotContext) => void
  /** 悬停或点击展开子菜单 */
  menu?: PluginSlotMenuItemDef[]
  /** 默认 hover+click 均可展开 */
  menuOpenOn?: 'hover' | 'click' | 'both'
}

export interface AssistantReplyCompleteEvent {
  mode: 'send' | 'regenerate'
  traceId?: string
}

/** 服务端落盘成功（SSE arousal.persist 或等价 JSON） */
export interface AssistantReplyPersistedEvent {
  mode: 'send' | 'regenerate'
  traceId?: string
  turnOrdinal?: number
  receiveId?: string
  isFirstTurn?: boolean
}

export interface PluginFormFieldOption {
  value: string
  labelKey?: string
  /** 直接展示文案（优先于 labelKey） */
  label?: string
  /** checkboxGroup：为 true 时不可取消勾选 */
  locked?: boolean
}

export interface PluginFormFieldDef {
  key: string
  labelKey: string
  type?:
    | 'text'
    | 'textarea'
    | 'json'
    | 'integer'
    | 'radio'
    | 'apiPreset'
    | 'lorebook'
    | 'checkboxGroup'
  options?: PluginFormFieldOption[]
  /** 单条件，或数组（全部满足才显示） */
  visibleWhen?:
    | { field: string; equals: unknown }
    | Array<{ field: string; equals: unknown }>
  hintKey?: string
  /** integer：可选下限（缺省 0） */
  min?: number
  /** integer：可选上限 */
  max?: number
  /** 为 true 时字段只读展示 */
  readOnly?: boolean
  /** textarea：初始行数（缺省 3） */
  rows?: number
  /** textarea：auto-grow 上限（缺省 12；dialog 设 height 时由宿主铺满，忽略此项） */
  maxRows?: number
}

export interface PluginFormDialogTabDef {
  id: string
  labelKey: string
  /** 该 Tab 下主按钮文案；缺省回退 submitKey / submitKeys */
  submitKey?: string
}

export interface PluginFormDialogDef {
  titleKey: string
  /**
   * 多模式标题：按 `String(model.mode)` 查表；缺键回退 `titleKey`。
   * 模式名由插件自定，宿主不解释。
   */
  titleKeys?: Record<string, string>
  bodyKey?: string
  /**
   * 弹窗宽度（CSS 长度或 px 数字）。
   * 缺省跟随全站 dialog clamp；显式设置时覆盖（`plugin-form-dialog-surface--custom-width`）。
   */
  maxWidth?: string | number
  /** 弹窗高度（CSS 长度或 px 数字）；设置后卡片定高，textarea/`json` 铺满剩余空间 */
  height?: string | number
  fields: PluginFormFieldDef[]
  /**
   * 可选顶栏 Tab。激活 id 写在 model[tabField]（默认 `tab`）。
   * 字段可用 `visibleWhen: { field: 'tab', equals: '…' }` 切换。
   */
  tabs?: PluginFormDialogTabDef[]
  /** Tab 状态字段名，默认 `tab` */
  tabField?: string
  /** 为 false 时不展示 Tab 栏（如按 mode 隐藏） */
  tabsVisible?: (model: Record<string, unknown>) => boolean
  /** 多模式主按钮文案，按 `String(model.mode)` 查表；与 submitKey 二选一 */
  submitKeys?: Record<string, string>
  /** 单按钮对话框（如导出） */
  submitKey?: string
  cancelKey?: string
  /** 可选第三按钮（如预览「跳过」） */
  skipKey?: string
  /** 禁止点击遮罩或 Esc 关闭（避免误触中断） */
  persistent?: boolean
  canSubmit: (model: Record<string, unknown>) => boolean
  onSubmit: (
    host: PluginWebHost,
    model: Record<string, unknown>,
  ) => void | Promise<void>
  onCancel?: (
    host: PluginWebHost,
    model: Record<string, unknown>,
  ) => void | Promise<void>
  onSkip?: (
    host: PluginWebHost,
    model: Record<string, unknown>,
  ) => void | Promise<void>
  /** 可选额外动作按钮文案（如预览「重新生成」、润色） */
  extraActionKey?: string
  /** 为 false 时不展示额外动作（如 debug 门控、按 mode 隐藏） */
  extraActionVisible?: (
    host: PluginWebHost,
    model: Record<string, unknown>,
  ) => boolean
  /** 与 canSubmit 类似，控制额外动作是否可点 */
  extraActionCanSubmit?: (model: Record<string, unknown>) => boolean
  onExtraAction?: (
    host: PluginWebHost,
    model: Record<string, unknown>,
  ) => void | Promise<void>
}

export interface PluginSettingsCompanionStatusRow {
  icon: string
  text: string
  tone?: 'muted' | 'accent'
}

export interface PluginSettingsCompanionView {
  title: string
  rows: PluginSettingsCompanionStatusRow[]
  actionLabel?: string
  onAction?: () => void
}

export interface PluginSettingsCompanionPanelContext {
  conversationId: string
  convModel: Record<string, unknown>
  globalModel: Record<string, unknown>
}

export interface PluginSettingsCompanionPanelDef {
  /** 与 schema `companionPanel` 字符串匹配 */
  id: string
  getView: (
    ctx: PluginSettingsCompanionPanelContext,
  ) => PluginSettingsCompanionView | null
}

export interface PluginConfirmOptions {
  title: string
  body: string
  confirmLabel?: string
  cancelLabel?: string
  confirmColor?: string
}

export interface PluginChooseButton {
  id: string
  label: string
  color?: string
}

export interface PluginChooseOptions {
  title: string
  body: string
  cancelLabel?: string
  buttons: PluginChooseButton[]
}

export interface AssistantContentSaveGuardContext {
  conversationId: string
  turnOrdinal: number
  segmentIndex: number
  content: string
}

export interface PluginNotifyOptions {
  /** 是否弹 snackbar；默认 true；静默通知显式 false */
  snackbar?: boolean
  /** snackbar 自动关闭毫秒；默认 4000；仅影响浮层，不影响中心未读 */
  timeout?: number
  level?: 'info' | 'success' | 'warning' | 'error'
  action?: NotificationAction
  snackbarActions?: Array<{
    label: string
    action?: PluginNotifyOptions['action']
  }>
  dedupeKey?: string
  expiresAt?: string
}

export interface PluginProgressOptions {
  message?: string
  phase?: string
  done: number
  total: number
  /** 等待阶段使用不确定进度动画 */
  indeterminate?: boolean
  /** 显示「强制中断」并中止进行中的插件 API 请求 */
  abortable?: boolean
  abortLabel?: string
}

export interface ConversationMeta {
  conversationId: string
  title: string
  userDisplayName: string
  assistantDisplayName: string
  exportedAt: string
  characterIds: string[]
  userCharacterId: string | null
}

export interface ConversationScopeOptions {
  /** 默认 true；false 时只读且不占写锁 */
  writeLock?: boolean
  /** 默认 true；loading / 再生中拒绝进入 scope */
  requireIdle?: boolean
}

export type LorebookTriggerMode = 'keyword' | 'constant' | 'vector'

export interface LorebookSummaryDto {
  id: string
  name: string
  updatedAt: string
}

export interface LorebookGroupDto {
  id: string
  name: string
  order: number
  description?: string
}

export interface LorebookEntryDto {
  id: string
  groupId: string
  title: string
  content: string
  comment?: string
  enabled: boolean
  order: number
  keys: string[]
  constant: boolean
  triggerMode?: LorebookTriggerMode
  priority: number
  createdAt: string
  updatedAt: string
}

export interface LorebookDto {
  id: string
  name: string
  description?: string
  groups: LorebookGroupDto[]
  entries: LorebookEntryDto[]
  createdAt: string
  updatedAt: string
}

export interface LorebookEntryCreateBody {
  groupId?: string
  title: string
  content: string
  keys?: string[]
  comment?: string
  enabled?: boolean
  constant?: boolean
  triggerMode?: LorebookTriggerMode
  priority?: number
  order?: number
}

export interface LorebookEntryPatchBody {
  title?: string
  content?: string
  keys?: string[]
  comment?: string
  enabled?: boolean
  constant?: boolean
  triggerMode?: LorebookTriggerMode
  priority?: number
  order?: number
  groupId?: string
}

export interface PluginCompleteRequest {
  /** 省略时由宿主按对话 pluginSettings → 全局插件 settings → activePresetId 解析 */
  apiConfigId?: string
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
  modelOverride?: string
  stream?: boolean
  responseFormat?: 'json_object' | 'text'
}

export interface PluginCompleteResponse {
  ok: true
  content: string
  usage?: { promptTokens?: number; completionTokens?: number }
  latencyMs?: number
}

/** DOC/devNotes/39 · prepareContextBlocks（步骤 1 取块） */
export interface PluginPrepareContextBlocksRequest {
  blocks: ContextBlockSpec[]
}

export type PluginPrepareContextBlocksResponse = PluginContextBlocksSuccess

export type { AssemblePluginPromptRequest, AssemblePluginPromptSuccess }

export interface LorebookNormalizeEntryRefsRequest {
  lorebookId: string
  entryIds: Record<string, string>
  validKeys: string[]
}

export interface LorebookApplyOrderRequest {
  scope?: 'full' | 'partial'
  groupIds?: string[]
  entriesByGroup?: Record<string, string[]>
}

export interface LorebookApplyOrderResult {
  ok: true
  lorebook: LorebookDto
  changed: number
  savedAt: string
}

export interface LorebookEnsureRequest {
  nameTemplate?: string
}

export interface LorebookEnsureResult {
  id: string
  name: string
  created: boolean
}

export interface PluginCompletePreflightResult {
  ok: boolean
  promptTokens: number
  budget: number
  contextLength: number | null
  outputReserve: number
  model: string | null
  encoding: string
  code?: string
}

export type { PluginHostApiError } from '@/plugins/plugin-host-api-error'
export { isPluginHostApiError } from '@/plugins/plugin-host-api-error'

/** `send` / `sendWithPlugins` / `regenerateWithPlugins`：成功为 undefined，失败为可展示文案（用户中止不返回） */
export type PluginChatSendError = string | undefined

export interface PluginWebHost {
  registerSlotButton(slot: string, def: PluginSlotButtonDef): void
  /**
   * 注册 Composer 行首 slash 命令（S3）。
   * 仅注册命令名与 handler；宿主不解析子参数、不做插件特化。
   * scoped host 会绑定本插件 id，供 `unregisterComposerSlashCommandsForPlugin` 使用。
   */
  registerComposerSlashCommand(
    name: string,
    handler: (
      ctx: { conversationId: string; raw: string; args: string },
    ) => void | Promise<void>,
    spec?: {
      id?: string
      example?: string
      descriptionKey?: string
    },
  ): void
  registerFormDialog(
    pluginId: string,
    def: PluginFormDialogDef,
    dialogId?: string,
  ): void
  openFormDialog(
    pluginId: string,
    model: Record<string, unknown>,
    dialogId?: string,
    opts?: PluginFormDialogOpenOpts,
  ): void
  /** 对话设置 schema companion：插件提供 view model，宿主只渲染通用壳 */
  registerSettingsCompanionPanel(
    pluginId: string,
    def: PluginSettingsCompanionPanelDef,
  ): void
  composer: ComposerRef
  session: ChatSession
  t: (key: string, params?: Record<string, unknown>) => string
  /** 解析插件命名空间键：`plugins.{pluginId}.{key}` */
  pluginKey: (key: string) => string
  turn: {
    isLastUserTurn: (turn: ChatTurnItem) => boolean
    isTurnAwaitingAssistant: (turn: ChatTurnItem) => boolean
  }
  chat: {
    /** 普通发送（不传 body.plugins）；成功为 undefined，失败为可展示文案 */
    send: (userText: string) => Promise<PluginChatSendError>
    sendWithPlugins: (
      userText: string,
      plugins: ConversationChatRequestPlugins,
    ) => Promise<PluginChatSendError>
    regenerateWithPlugins: (
      listIndex: number,
      userText: string,
      plugins: ConversationChatRequestPlugins,
    ) => Promise<PluginChatSendError>
  }
  lifecycle: {
    onAssistantReplyComplete: (
      handler: (event: AssistantReplyCompleteEvent) => void,
    ) => () => void
    onAssistantReplyPersisted: (
      handler: (event: AssistantReplyPersistedEvent) => void,
    ) => () => void
    /** swipe / 轮次数据变更（宿主 Vue 响应式触发，插件 bundle 勿用自带 watch） */
    onTurnDataChanged: (handler: () => void) => () => void
    /** `loading` / `regeneratingTurnOrdinal` 变化（发消息、再生开始/结束） */
    onGeneratingChanged: (handler: () => void) => () => void
    /** 新分支已创建；携带新分支及其直接父路径。 */
    onBranchCreated: (
      handler: (event: {
        conversationId: string
        parentBranchPath: string
        branchPath: string
      }) => void | Promise<void>,
    ) => () => void
    /**
     * 助手正文保存前。返回改写后的 content；`null` 取消保存。
     * 宿主按注册顺序调用，不解释 content 语义。
     */
    onBeforeAssistantContentSave: (
      handler: (
        ctx: AssistantContentSaveGuardContext,
      ) => Promise<string | null> | string | null,
    ) => () => void
  }
  conversation: {
    getId(): string
    getMeta(): Promise<ConversationMeta>
    /** 读取当前 active branch；读取失败时 reject，避免误写主路径。 */
    getActiveBranchPath(): Promise<string>
    runScope(
      opts: ConversationScopeOptions,
      fn: (ctx: ConversationBatchContext) => Promise<void>,
    ): Promise<void>
    /** `runScope({ writeLock: true, requireIdle: true }, fn)` 的别名 */
    runBatch(fn: (ctx: ConversationBatchContext) => Promise<void>): Promise<void>
    refresh(): Promise<void>
    getPluginSettings(): Promise<Record<string, unknown>>
    /** 当前会话插件设置的同步快照（来自宿主 store） */
    getPluginSettingsSnapshot(): Record<string, unknown>
    /** 会话 pluginSettings 变更时回调（含 Tab 与 footer 等写入） */
    onPluginSettingsChanged(
      handler: (settings: Record<string, unknown>) => void,
    ): () => void
    patchPluginSettings(
      partial: Record<string, unknown>,
    ): Promise<Record<string, unknown>>
    /** 本对话已绑定的资料库 id 列表（注入用） */
    getLorebookIds(): Promise<string[]>
    /** 替换本对话资料库绑定列表；需 manifest `conversation.bindings.write` */
    patchLorebookIds(lorebookIds: string[]): Promise<string[]>
    /** 获取插件流程的对话占用；必须在流程结束时用同一 owner 和 token 释放。 */
    acquirePluginHold(owner: string): string
    releasePluginHold(owner: string, token: string): void
    hasPluginHold(owner: string, token: string): boolean
  }
  lorebook: {
    list(): Promise<LorebookSummaryDto[]>
    get(id: string): Promise<LorebookDto>
    createEntry(
      lorebookId: string,
      body: LorebookEntryCreateBody,
    ): Promise<LorebookEntryDto>
    createEntriesBatch(
      lorebookId: string,
      entries: LorebookEntryCreateBody[],
    ): Promise<LorebookEntryDto[]>
    patchEntry(
      lorebookId: string,
      entryId: string,
      body: LorebookEntryPatchBody,
    ): Promise<LorebookEntryDto>
    normalizeEntryRefs(
      req: LorebookNormalizeEntryRefsRequest,
    ): Promise<Record<string, string>>
    applyOrder(
      lorebookId: string,
      req: LorebookApplyOrderRequest,
    ): Promise<LorebookApplyOrderResult>
    ensure(req?: LorebookEnsureRequest): Promise<LorebookEnsureResult>
  }
  regex: {
    listRules(opts?: { phases?: RegexPhase[] }): Promise<RegexRuleSummary[]>
    applyText(
      text: string,
      ruleIds: string[] | 'all',
      ctx: RegexApplyContext,
    ): Promise<string>
    applyMessages(
      messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
      ruleIds: string[] | 'all',
      ctx: {
        phase: RegexPhase
        tailOrdinal: number
        turnOrdinalByIndex?: (
          index: number,
          msg: { role: 'system' | 'user' | 'assistant'; content: string },
        ) => number | undefined
      },
    ): Promise<{ role: 'system' | 'user' | 'assistant'; content: string }[]>
  }
  api: {
    listPresets(): Promise<{ id: string; alias: string }[]>
  }
  plugin: {
    complete(req: PluginCompleteRequest): Promise<PluginCompleteResponse>
    /** DOC/devNotes/39 · 步骤 1 声明式取块 */
    prepareContextBlocks(
      req: PluginPrepareContextBlocksRequest,
    ): Promise<PluginPrepareContextBlocksResponse>
    assemblePluginPrompt(
      req: Omit<AssemblePluginPromptRequest, 'conversationId'>,
    ): Promise<AssemblePluginPromptSuccess>
    completeWithContext(
      req: Omit<CompleteWithContextRequest, 'conversationId'>,
    ): Promise<CompleteWithContextSuccess>
    /** manifest `serverActions` 声明的自定义服务端动作 */
    runAction(
      action: string,
      body: Record<string, unknown>,
    ): Promise<Record<string, unknown>>
  }
  token: {
    preflightComplete(req: {
      apiConfigId?: string
      messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
    }): Promise<PluginCompletePreflightResult>
  }
  plugins: {
    getUserSettings(): Promise<Record<string, unknown>>
    /** 已加载则同步读；未加载返回 `{}`（scoped host） */
    getUserSettingsSnapshot(): Record<string, unknown>
    /** 设置 → 插件 保存全局 settings 后回调（仅 scoped host） */
    onUserSettingsChanged?(
      handler: (settings: Record<string, unknown>) => void,
    ): () => void
  }
  macros: {
    /** 按当前会话上下文展开 `{{user}}` `{{char}}` 等与主对话一致的宏 */
    expand(
      text: string,
      opts?: { apiConfigId?: string; toTurn?: number; persistVars?: boolean },
    ): Promise<string>
  }
  render: {
    richMessageToHtml(text: string): string
    reasoningToHtml(text: string): string
  }
  ui: {
    notify(title: string, body?: string, opts?: PluginNotifyOptions): void
    confirm(opts: PluginConfirmOptions): Promise<boolean>
    /** 多按钮选择；取消 / 点遮罩 → `null`，否则为按钮 `id` */
    choose(opts: PluginChooseOptions): Promise<string | null>
    openFormDialog(
      pluginId: string,
      model: Record<string, unknown>,
      dialogId?: string,
      opts?: PluginFormDialogOpenOpts,
    ): void
    progress(opts: PluginProgressOptions): void
    clearProgress(): void
    panel: {
      register(opts: {
        placement: 'leftRail' | 'rightRail'
        pluginId: string
        tabIcon: string
        tabLabelKey: string
        interactive?: boolean
        routes?: string[]
      }): void
      setHtml(
        placement: 'leftRail' | 'rightRail',
        pluginId: string,
        html: string,
        opts?: { revision?: number },
      ): void
      open(placement: 'leftRail' | 'rightRail', pluginId?: string): void
      setHidden(placement: 'leftRail' | 'rightRail', hidden: boolean): void
      onEvent(
        placement: 'leftRail' | 'rightRail',
        pluginId: string,
        handlers: {
          onInput?: (e: { field: string; value: string; type: string }) => void
          onAction?: (e: { action: string; target: HTMLElement }) => void
          onCanvasMounted?: (e: { canvas: HTMLCanvasElement; canvasId: string }) => void
          onLiveTextMounted?: (e: { element: HTMLElement; textId: string }) => void
          onPointer?: (e: { canvasId: string; x: number; y: number }) => void
          onKeydown?: (e: { key: string; repeat: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }) => boolean | void
        },
      ): void
    }
  }
  /** 插件切换 slot 按钮外观后调用，触发 UI 刷新 */
  refreshSlotButtons: () => void
  /**
   * 注入本插件 CSS（写入 `<style data-plugin-styles="{pluginId}">`，同 id 重复调用为覆盖更新）。
   * 仅在 `createScopedPluginHost` 作用域内可用。
   */
  registerStyles(css: string): void
}

export interface PluginWebModule {
  register?: (host: PluginWebHost) => void
}

export interface PluginRegistryPublicEntry {
  id: string
  name: string
  version: string
  order: number
  slots: string[]
  webEntry: string | null
  /** manifest.permissions；Web host.conversation enforce 用 */
  permissions?: string[]
  eagerOnRoutes?: string[]
}

export interface PluginFormDialogOpenOpts {
  /** 传给 `titleKey` 的 i18n 插值参数 */
  titleParams?: Record<string, unknown>
}

export interface OpenPluginFormState {
  pluginId: string
  dialogId?: string
  model: Record<string, unknown>
  titleParams?: Record<string, unknown>
}
