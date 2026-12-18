import type { GroupChatSettings, GroupChatTurnState } from '@/utils/group-chat-settings'

export interface ChatSessionProps {
  conversationId: string
  conversationPromptPresetId?: string | null
  conversationCharacterIds?: string[]
  /** 绑定角色 displayName，供 `/@` 解析（与 characterIds 同序） */
  conversationCharacterDisplayNames?: string[]
  conversationLorebookIds?: string[]
  conversationUserName?: string | null
  conversationUserCharacterId?: string | null
  /** 会话 groupChat.enabled；缺省 false */
  groupChatEnabled?: boolean
  /** 完整群聊设置（权重、衰减、autoContinue 等） */
  groupChatSettings?: GroupChatSettings
}

export interface ReceiveItem {
  id: string
  content: string
  reasoning?: string
  /** 助手生成耗时（毫秒），来自 runtime.durationMs */
  durationMs?: number
  /** 发往模型的 prompt token：优先上游 usage.prompt_tokens，否则 tiktoken 估算（runtime.estimatedTokens） */
  estimatedTokens?: number
  /** 助手回复 token（上游 usage.completion_tokens，缺省为 tiktoken 估算） */
  completionTokens?: number
  /** 生成该条回复时使用的模型名，来自 runtime.model */
  model?: string
}

export interface AssistantSegmentItem {
  id: string
  speakerCharacterId: string
  receives: ReceiveItem[]
  activeReceiveIndex: number
  meta?: { nextSpeakerHint?: string; skipSpeakQuotaDeduction?: boolean }
}

export interface ChatTurnItem {
  turnId?: string
  user: string
  turnOrdinal: number
  segments?: AssistantSegmentItem[]
  activeSegmentIndex?: number
  speakerQueue?: string[]
  speakerCharacterId?: string
  /** 群聊：本 user turn 发言额度（与磁盘 groupChatTurnState 对齐） */
  groupChatTurnState?: GroupChatTurnState
  /** 落盘插件快照（turn.plugins[] 条目） */
  plugins?: unknown[]
}

export interface ChatPersistPayload {
  ok: boolean
  error?: string
  turnOrdinal?: number
  /** 落盘分配的 turnId，供前端增量 patch、避免全量 reload 后分支 fork */
  turnId?: string
  receiveId?: string
  isFirstTurn?: boolean
  /** persist 阶段 regex 后落盘的 user 正文 */
  finalUserText?: string
  /** persist 阶段 regex 后落盘的 assistant 正文 */
  finalAssistantContent?: string
  finalAssistantReasoning?: string
  /** skip 窗口回溯 persist 改动的历史轮 */
  retro?: RetroPersistTurnPayload[]
  retroStatus?: RetroPersistStatus
  /** 落盘轮次的 plugins[] 快照（与磁盘一致） */
  plugins?: unknown[]
  /** 落盘 receive.runtime（供前端增量 patch token，避免 reload） */
  estimatedTokens?: number
  completionTokens?: number
  durationMs?: number
  model?: string
  segmentIndex?: number
  activeSegmentIndex?: number
  speakerCharacterId?: string
  nextSpeakerCharacterId?: string | null
  /** 衰减掷骰失败，本轮群聊接续结束 */
  groupChatDecayStopped?: boolean
  /** next@ 模式 hint 无效，需手动选下一位 */
  groupChatNeedsManualContinue?: boolean
  /** 群聊 Continue 改选合法 speaker（服务端 quotaRemaining 计算） */
  eligibleSpeakerCharacterIds?: string[]
  /** 本 user turn 发言额度快照 */
  groupChatTurnState?: GroupChatTurnState
}

export interface RetroPersistTurnPayload {
  turnOrdinal: number
  finalUserText: string
  finalAssistantContent: string
  finalAssistantReasoning?: string
  receives: {
    id: string
    content: string
    reasoning?: string
  }[]
  activeReceiveIndex: number
}

export interface RetroPersistStatus {
  attempted: number[]
  changed: number[]
  failed?: number[]
}

/** PATCH 编辑落盘：persist regex 后的轮次正文 */
export interface TurnPatchPersistPayload {
  ok: true
  finalUserText: string
  receives: {
    id: string
    content: string
    reasoning?: string
    durationMs?: number
    estimatedTokens?: number
    completionTokens?: number
    model?: string
  }[]
  activeReceiveIndex: number
  plugins?: unknown[]
}

export type PersistTurnToServerResult =
  | { ok: false }
  | { ok: true; turn: ChatTurnItem }

export interface ChatPromptSnapshotEntry {
  savedAt: string
  chunkName: string
  turnId: string
  turnOrdinal: number
  /** 群聊同 turn 多 segment 时区分；缺省 0（兼容旧条目） */
  segmentIndex?: number
  receiveId?: string
  messages: { role: string; content: string }[]
}

export interface MemoryAuditHit {
  turnId: string
  turnOrdinal: number
  score: number
  included: boolean
}

export interface LoreAuditMatch {
  lorebookId: string
  entryId: string
  title?: string
  mode: 'keyword' | 'vector' | 'constant'
  score?: number
  included: boolean
}

export interface KnowledgeAuditHit {
  kbId: string
  kbName: string
  fileId: string
  fileName: string
  chunkId: string
  ordinal: number
  score: number
  included: boolean
}

export interface AssemblyAudit {
  estimatedTokens: number
  tokenModel?: string
  memory: {
    enabled: boolean
    hits: MemoryAuditHit[]
    droppedCount: number
  }
  lore: {
    lorebookIds: string[]
    matched: LoreAuditMatch[]
    droppedCount: number
  }
  /** 旧审计条目可能缺省 */
  knowledge?: {
    knowledgeBaseIds: string[]
    enabled: boolean
    hits: KnowledgeAuditHit[]
    droppedCount: number
  }
  history: {
    turnOrdinals: number[]
    droppedCount: number
  }
  budgetTrim?: {
    maxTokens?: number
    trimMaxTokens?: number
    tokensBeforeTrim?: number
  }
  plugins?: {
    tokenReserve: number
    items: { pluginId: string; tokens: number }[]
  }
}

export interface CallAuditEntry {
  kind: 'chat' | 'embedding' | 'plugin.complete'
  purpose?: string
  pluginId?: string
  apiConfigId?: string
  model?: string
  latencyMs?: number
  usage?: {
    promptTokens?: number
    completionTokens?: number
  }
}

export interface AssemblyTimingMs {
  total: number
  memory?: number
  characters?: number
  lore?: number
  /** lore 结束后 → 宏展开完成；约等于 knowledge+pluginReserve+budgetTrim+macros */
  assembleAndTrim?: number
  knowledge?: number
  pluginReserve?: number
  budgetTrim?: number
  budgetTrimAssemblePasses?: number
  macros?: number
  regexOutgoing?: number
  pluginsAfterAssemble?: number
}

export interface UpstreamTimingMs {
  toResponseHeaders?: number
  toFirstToken?: number
  firstTokenToLastToken?: number
  total?: number
  tps?: number
  tpsTokenSource?: 'upstream' | 'estimated'
  tpsTokenCount?: number
}

export interface PersistTimingMs {
  regex?: number
  diskAndAudit?: number
  retro?: number
  total?: number
}

export interface StreamAuditStats {
  contentChars: number
  reasoningChars: number
  contentTokensEst?: number
  reasoningTokensEst?: number
  completionTokensUpstream?: number
}

export interface PerformanceAudit {
  assemblyMs?: AssemblyTimingMs
  preUpstreamMs?: number
  upstreamMs?: UpstreamTimingMs
  persistMs?: PersistTimingMs
  stream?: StreamAuditStats
}

export interface AgentAuditToolTrace {
  name: string
  argumentsPreview: string
  resultPreview: string
  ok: boolean
  errorCode?: string
}

export interface AgentAuditStep {
  stepIndex: number
  finishReason?: string
  tools: AgentAuditToolTrace[]
  /** 并行子 agent 臂 id；缺省 = 主 cursor loop */
  armId?: string
}

export interface AgentAudit {
  stopReason: string
  toolsOffered?: string[]
  steps: AgentAuditStep[]
}

export interface ChatAuditSnapshotEntry extends ChatPromptSnapshotEntry {
  assembly?: AssemblyAudit
  groupChat?: GroupChatAuditSnapshot
  calls?: CallAuditEntry[]
  plugins?: Record<string, unknown>[]
  performance?: PerformanceAudit
  agent?: AgentAudit
}

export interface GroupChatDiceBidAuditRow {
  characterId: string
  eligible?: boolean
  skipReason?: 'consecutive' | 'quota' | 'muted'
  quotaRemaining?: number
  speakCount: number
  probability: number
  weight: number
  roll?: number
  passed?: boolean
  score?: number
}

export interface GroupChatDiceAudit {
  segmentCount: number
  bids: GroupChatDiceBidAuditRow[]
  winnerCharacterId: string | null
  outcome: 'winner' | 'allFailedStop' | 'allFailedFirstSegmentFallback' | 'noEligible'
}

export interface GroupChatSpeakerAudit {
  speakerMode?: 'sequential' | 'dice' | 'next@'
  phase: 'firstSegment' | 'nextAfterSegment'
  method: string
  segmentIndex: number
  maxSegmentsPerTurn?: number
  speakerCharacterId?: string | null
  nextSpeakerHint?: string
  decayStopped?: boolean
  needsManualContinue?: boolean
  firstSegmentAllFailFallback?: boolean
  dice?: GroupChatDiceAudit
}

export interface GroupChatAuditSnapshot {
  segmentSpeakerCharacterId?: string
  segmentPick?: GroupChatSpeakerAudit
  nextSpeaker?: GroupChatSpeakerAudit
}

export interface AssembleMessagesResult {
  messages: { role: string; content: string }[]
  estimatedTokens: number
  droppedLoreCount?: number
  droppedHistoryCount: number
  droppedMemoryCount?: number
  memoryTurnIds?: string[]
}
