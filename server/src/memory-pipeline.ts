import type { HistorySettings } from './history-settings.js'
import { limitHistoryTurnRows } from './history-settings.js'
import {
  HISTORY_XML_DEFAULT_TURNS,
  type MemorySettings,
} from './memory-settings.js'
import {
  buildMemoryRecallVectors,
  resolveMemoryCorpusOptions,
} from './memory-corpus.js'
import { loadTurnsForMemoryHits } from './memory-hits.js'
import {
  searchTurnMemoryVectors,
  type MemorySearchHit,
} from './memory-store.js'
import {
  assistantTextFromTurn,
  formatMemoryXml,
  memoryItemsToScanPlainText,
  turnsToHistoryMessages,
  turnsToHistoryScanPlainText,
} from './turn-memory-xml.js'
import {
  readTurnsInOrdinalRange,
  readTurnsTail,
} from './chunk-chain.js'
import type { TurnRecord } from './chat-turn-types.js'
import { buildAllowedBranchPathsForActive } from './chunk-path.js'
import { readConversationIndex } from './chat-storage.js'
import { isApiCredentialError } from './api-credential-resolve.js'
import { resolveEmbeddingApiCredentials } from './embedding-credential-resolve.js'
import { embeddingIndexMatchesProvider } from './embedding-profile.js'
import {
  hybridFtsSpecsMatch,
  type HybridFtsSettings,
} from './hybrid-fts-settings.js'

export interface MemoryPipelineInput {
  conversationId: string
  userText: string
  memorySettings: MemorySettings
  memoryHybridFts: HybridFtsSettings
  historySettings: HistorySettings
  /** 再生等：不含 turnOrdinal >= 该值的轮次 */
  historyBeforeTurnOrdinalExclusive?: number | null
  /** 同 turn 内 history 仅含 segmentIndex < exclusive 的 segment */
  historyPartialTurn?: { turnOrdinal: number; segmentIndexExclusive: number }
  /** 旧 turn 迁移缺省 speaker */
  defaultSpeakerCharacterId?: string
  /** 当前 active 分支；默认主路径 ""，召回含祖先路径 */
  activeBranchPath?: string | null
}

export interface MemoryEmbeddingCallAudit {
  latencyMs: number
  model?: string
}

export interface MemoryPipelineResult {
  /** 注入 history 的 turn 行（与 recentHistoryMessages 同源） */
  recentTurns: TurnRecord[]
  recentHistoryMessages: { role: 'user' | 'assistant'; content: string }[]
  /** 近期 history 对应 turnOrdinal（审计用） */
  recentHistoryTurnOrdinals: number[]
  /** 供 lore / 知识库扫描（已按 memory 剥离设置去噪；非注入 XML） */
  recentHistoryScanText: string
  /** 向量召回项（裁切前全量；§14.4 统一预算循环在 assemble 侧处理） */
  memoryItems: { turn: TurnRecord; score: number }[]
  /** 由 memoryItems 格式化的 XML，供 prompt 注入 */
  memoryText: string
  /** 召回 memory 的扫描纯文本（剥离插件块；供 lore/knowledge scan） */
  memoryScanText: string
  memoryTurnIds: string[]
  memoryHits: MemorySearchHit[]
  embeddingCall?: MemoryEmbeddingCallAudit
}

/** 近期 history XML 窗口轮数 */
export function resolveHistoryXmlTurnCount(
  historySettings: HistorySettings,
): number {
  if (historySettings.limitEnabled) {
    return Math.max(1, Math.floor(historySettings.maxTurns))
  }
  return HISTORY_XML_DEFAULT_TURNS
}

export function selectRecentTurns(
  all: TurnRecord[],
  count: number,
  beforeExclusive?: number | null,
): TurnRecord[] {
  let rows = all.slice()
  if (
    typeof beforeExclusive === 'number' &&
    !Number.isNaN(beforeExclusive)
  ) {
    rows = rows.filter((t) => t.turnOrdinal < beforeExclusive)
  }
  rows.sort((a, b) => a.turnOrdinal - b.turnOrdinal)
  const limited = limitHistoryTurnRows(rows, {
    limitEnabled: true,
    maxTurns: count,
  })
  return limited
}

export function lastAssistantBeforeExclusive(
  turns: TurnRecord[],
  beforeExclusive?: number | null,
): string {
  let pool = turns.slice().sort((a, b) => a.turnOrdinal - b.turnOrdinal)
  if (
    typeof beforeExclusive === 'number' &&
    !Number.isNaN(beforeExclusive)
  ) {
    pool = pool.filter((t) => t.turnOrdinal < beforeExclusive)
  }
  const last = pool.length > 0 ? pool[pool.length - 1] : null
  return last ? assistantTextFromTurn(last) : ''
}

/** 组装 / memory 热路径：尾部或再生前窗口，避免 readAllTurns */
export async function loadTurnsForMemoryPipeline(
  conversationId: string,
  historyCount: number,
  beforeExclusive?: number | null,
  activeBranchPath?: string | null,
): Promise<TurnRecord[]> {
  const slack = 2
  if (
    typeof beforeExclusive === 'number' &&
    !Number.isNaN(beforeExclusive)
  ) {
    const end = beforeExclusive - 1
    if (end < 0) return []
    const from = Math.max(0, end - historyCount - slack)
    return readTurnsInOrdinalRange(
      conversationId,
      from,
      end,
      activeBranchPath,
    )
  }
  const window = Math.max(historyCount, slack) + 1
  const { turns } = await readTurnsTail(
    conversationId,
    window,
    activeBranchPath,
  )
  return turns
}

/**
 * §14.9 阶段一：由 userInput 驱动 memory + history（lore 在之后用 scanCorpus）。
 */
export async function runMemoryPipeline(
  input: MemoryPipelineInput,
): Promise<MemoryPipelineResult> {
  const historyCount = resolveHistoryXmlTurnCount(input.historySettings)
  const pipelineTurns = await loadTurnsForMemoryPipeline(
    input.conversationId,
    historyCount,
    input.historyBeforeTurnOrdinalExclusive,
    input.activeBranchPath,
  )
  const recentTurns = selectRecentTurns(
    pipelineTurns,
    historyCount,
    input.historyBeforeTurnOrdinalExclusive,
  )
  const recentHistoryMessages = turnsToHistoryMessages(recentTurns, {
    defaultSpeakerCharacterId: input.defaultSpeakerCharacterId,
    partialTurn: input.historyPartialTurn,
  })
  const recentTurnIds = new Set(recentTurns.map((t) => t.turnId))

  let memoryItems: { turn: TurnRecord; score: number }[] = []
  let memoryHits: MemorySearchHit[] = []

  const userText = input.userText.trim()
  let embeddingCall: MemoryEmbeddingCallAudit | undefined
  const corpusOptions = await resolveMemoryCorpusOptions(input.memorySettings)
  const recentHistoryScanText = turnsToHistoryScanPlainText(
    recentTurns,
    corpusOptions,
    { partialTurn: input.historyPartialTurn },
  )
  let memoryProfileCurrent = false
  if (input.memorySettings.memoryEnabled && userText.length > 0) {
    const index = await readConversationIndex(input.conversationId)
    let provider: Awaited<ReturnType<typeof resolveEmbeddingApiCredentials>> | null =
      null
    try {
      provider = await resolveEmbeddingApiCredentials(input.conversationId)
    } catch (e) {
      if (!isApiCredentialError(e)) throw e
    }
    memoryProfileCurrent = Boolean(
      provider &&
        index &&
        embeddingIndexMatchesProvider(
          {
            embeddingProfile: index.memoryEmbeddingProfile,
            embeddingModel: index.memoryEmbeddingModel,
            embeddingDimensions: index.memoryEmbeddingDimensions,
          },
          provider,
        ) &&
        hybridFtsSpecsMatch(index.memoryHybridFtsProfile, input.memoryHybridFts),
    )
  }
  if (
    input.memorySettings.memoryEnabled &&
    userText.length > 0 &&
    memoryProfileCurrent
  ) {
    const lastAssistant = lastAssistantBeforeExclusive(
      pipelineTurns,
      input.historyBeforeTurnOrdinalExclusive,
    )
    const embStarted = performance.now()
    const recall = await buildMemoryRecallVectors(input.conversationId, {
      userText,
      lastAssistantRaw: lastAssistant,
      memorySettings: input.memorySettings,
      corpusOptions,
    })
    if (recall) {
      embeddingCall = {
        latencyMs: Math.round(performance.now() - embStarted),
      }
      const minRecentOrdinal =
        recentTurns.length > 0
          ? Math.min(...recentTurns.map((t) => t.turnOrdinal))
          : undefined
      memoryHits = await searchTurnMemoryVectors(
        input.conversationId,
        recall.vector,
        recall.ftsQueryText,
        input.memoryHybridFts,
        input.memorySettings.memoryTopK,
        recentTurnIds,
        minRecentOrdinal,
        buildAllowedBranchPathsForActive(input.activeBranchPath),
      )
      memoryItems = await loadTurnsForMemoryHits(
        input.conversationId,
        memoryHits,
        recentTurnIds,
      )
    }
  }

  const memoryText = formatMemoryXml(memoryItems)
  const memoryScanText = memoryItemsToScanPlainText(memoryItems, corpusOptions)
  const memoryTurnIds = memoryItems.map((x) => x.turn.turnId)

  return {
    recentTurns,
    recentHistoryMessages,
    recentHistoryTurnOrdinals: recentTurns.map((t) => t.turnOrdinal),
    recentHistoryScanText,
    memoryItems,
    memoryText,
    memoryScanText,
    memoryTurnIds,
    memoryHits,
    ...(embeddingCall ? { embeddingCall } : {}),
  }
}
