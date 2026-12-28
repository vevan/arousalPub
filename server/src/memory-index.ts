import { createEmbeddingWithCredentials } from './embedding-client.js'
import type { TurnRecord } from './chat-turn-types.js'
import {
  readConversationIndex,
  resolvedLorebookIds,
  updateConversationMemoryEmbeddingModel,
} from './chat-storage-io.js'
import { isApiCredentialError } from './api-credential-resolve.js'
import {
  resolveEmbeddingApiCredentials,
  type ResolvedEmbeddingCredentials,
} from './embedding-credential-resolve.js'
import { createKeyedCoalesceScheduler } from './keyed-serial-queue.js'
import {
  countLorebookVectorEntriesByIds,
  reindexLorebooksByIds,
} from './lorebook-vector-index.js'
import {
  commitTurnMemoryRebuild,
  deleteConversationMemoryIndex,
  deleteTurnMemoryVector,
  discardTurnMemoryRebuild,
  optimizeTurnMemoryTable,
  upsertTurnMemoryRowsBatch,
  writeTurnMemoryRebuildWindow,
  type TurnMemoryRow,
} from './memory-store.js'
import {
  readGlobalChunkSettings,
  readGlobalHybridFtsSettings,
  readGlobalMemorySettings,
} from './user-preferences-file.js'
import {
  buildMemoryEmbeddingCorpus,
  type MemoryCorpusOptions,
  RAW_MEMORY_CORPUS_OPTIONS,
  resolveMemoryCorpusOptions,
} from './memory-corpus.js'
import { resolveMemorySettings } from './memory-settings.js'
import {
  formatHybridFtsSpec,
  hybridFtsSpecsMatch,
  parseHybridFtsSettingsStrict,
  resolveEffectiveHybridFtsSettings,
  type HybridFtsSettings,
} from './hybrid-fts-settings.js'
import {
  enumerateAllChunkChains,
  readChunkFileAt,
  resolveChunkTurnsPerFile,
} from './chunk-chain.js'
import { mainPathChunkLocation, normalizeBranchPath } from './chunk-path.js'
import { embedTextsInBatches, isEmbeddingBatchOk } from './embedding-batch.js'
import { storedEmbeddingProfile } from './embedding-profile.js'
import { conversationMemoryHybridFtsAllowsUse } from './memory-index-ready.js'

export interface MemoryReindexPlan {
  turns: number
  loreEntries: number
  total: number
}

export interface MemoryReindexResult {
  ok: true
  indexed: number
  embeddingModel: string
  embeddingProfile: string
  hybridFtsSpec: string
  lorebooksReindexed: number
  lorebookEntriesIndexed: number
}

export interface MemoryReindexError {
  ok: false
  error: string
  detail?: string
}

export interface MemoryReindexProgress {
  done: number
  total: number
  stage:
    | 'planning'
    | 'collecting_turns'
    | 'embedding_turns'
    | 'writing_turns'
    | 'embedding_lorebooks'
    | 'finalizing'
  stageDone?: number
  stageTotal?: number
}

/** 按窗口切分重建有效行；尾窗按实际行数。 */
export function sliceMemoryReindexWindows<T>(
  items: readonly T[],
  windowSize: number,
): T[][] {
  const size = Math.max(1, Math.floor(windowSize) || 1)
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size) as T[])
  }
  return out
}

/** 可生成 embedding 语料的 turn（重建计划 / 执行共用） */
export function filterEmbeddableTurns(
  turns: TurnRecord[],
  corpusOptions: MemoryCorpusOptions = RAW_MEMORY_CORPUS_OPTIONS,
): TurnRecord[] {
  return turns.filter((t) => isTurnEligibleForMemoryEmbed(t, corpusOptions))
}

/** 单轮是否有非空 memory 语料 */
export function isTurnEligibleForMemoryEmbed(
  turn: TurnRecord,
  corpusOptions: MemoryCorpusOptions = RAW_MEMORY_CORPUS_OPTIONS,
): boolean {
  return buildMemoryEmbeddingCorpus(turn, corpusOptions).trim().length > 0
}

/** 本会话是否应执行 turn 向量 upsert（memory 开启 + Embeddings API 已配置） */
export async function isConversationMemoryEmbedActive(
  conversationId: string,
): Promise<boolean> {
  const idx = await readConversationIndex(conversationId)
  if (!idx) return false
  const global = await readGlobalMemorySettings()
  const effective = resolveMemorySettings(global, idx?.memorySettings)
  if (!effective.memoryEnabled) return false
  try {
    const creds = await resolveEmbeddingApiCredentials()
    return creds != null
  } catch (e) {
    if (isApiCredentialError(e)) return false
    throw e
  }
}

function lorebookIdsFromIndex(
  idx: Awaited<ReturnType<typeof readConversationIndex>>,
): string[] {
  if (!idx) return []
  return resolvedLorebookIds(idx)
}

async function countEmbeddableTurnsAlongChunkChain(
  conversationId: string,
): Promise<number> {
  const locations = await enumerateAllChunkChains(conversationId)
  let total = 0
  for (const loc of locations) {
    const chunk = await readChunkFileAt(
      conversationId,
      loc.branchPath,
      loc.chunkFileName,
    )
    total += filterEmbeddableTurns(chunk?.turns ?? []).length
  }
  return total
}

/** 统计本会话重建任务总量（可索引 turn + 向量资料条目） */
export async function planConversationMemoryReindex(
  conversationId: string,
): Promise<MemoryReindexPlan> {
  const idx = await readConversationIndex(conversationId)
  const lorebookIds = lorebookIdsFromIndex(idx)
  const turnCount = await countEmbeddableTurnsAlongChunkChain(conversationId)
  const loreEntries = await countLorebookVectorEntriesByIds(lorebookIds)
  return {
    turns: turnCount,
    loreEntries,
    total: turnCount + loreEntries,
  }
}

async function resolveConversationChunkTurnsPerFile(
  conversationId: string,
  chunkFileName?: string,
  branchPath = '',
): Promise<number> {
  if (chunkFileName) {
    const chunk = await readChunkFileAt(
      conversationId,
      branchPath,
      chunkFileName,
    )
    if (chunk) return resolveChunkTurnsPerFile(chunk, chunkFileName)
  }
  return (await readGlobalChunkSettings()).turnsPerFile
}

async function optimizeConversationMemoryTable(
  conversationId: string,
  settings: HybridFtsSettings,
  targetRowsPerFragment: number,
): Promise<void> {
  await optimizeTurnMemoryTable(conversationId, settings, {
    aggressiveCleanup: true,
    targetRowsPerFragment,
  }).then(() => undefined)
}

/** chunk 封存（滚动/拆分）：best-effort 合并 Lance 碎片 */
export async function sealChunkMemorySegment(
  conversationId: string,
  chunkFileName: string,
  branchPath = '',
): Promise<void> {
  const idx = await readConversationIndex(conversationId)
  const global = await readGlobalHybridFtsSettings()
  const effective = resolveEffectiveHybridFtsSettings(
    global,
    parseHybridFtsSettingsStrict(idx?.memoryHybridFts),
  )
  if (!hybridFtsSpecsMatch(idx?.memoryHybridFtsProfile, effective)) return
  const targetRowsPerFragment = await resolveConversationChunkTurnsPerFile(
    conversationId,
    chunkFileName,
    branchPath,
  )
  await optimizeConversationMemoryTable(
    conversationId,
    effective,
    targetRowsPerFragment,
  ).catch((e) => {
    // eslint-disable-next-line no-console
    console.warn('[memory-index] seal optimize failed:', e)
  })
}

/** 清除 Lance 表（删会话等；全量重建改走旁路新表，成功后再替换） */
export async function wipeConversationMemoryIndex(
  conversationId: string,
): Promise<void> {
  bumpMemoryReindexEpoch(conversationId)
  await deleteConversationMemoryIndex(conversationId)
}

type TurnMemoryScheduleOp =
  | {
      kind: 'upsert'
      conversationId: string
      turn: TurnRecord
      chunkFileName: string
      branchPath: string
    }
  | { kind: 'delete'; conversationId: string; turnId: string }

function turnMemoryOpKey(op: TurnMemoryScheduleOp): string {
  const turnId = op.kind === 'upsert' ? op.turn.turnId : op.turnId
  return `${op.conversationId}:${turnId}`
}

/**
 * Same turnId: coalesce fire-and-forget upserts to latest; delete overrides
 * pending upsert so embed order cannot resurrect a deleted row.
 */
const turnMemoryScheduler = createKeyedCoalesceScheduler<TurnMemoryScheduleOp>({
  keyOf: turnMemoryOpKey,
  merge: (previous, next) => {
    // delete 优先：不得被后续 upsert 覆盖，否则已删 turn 会被向量「复活」
    if (previous.kind === 'delete') return previous
    if (next.kind === 'delete') return next
    return next
  },
  process: async (op) => {
    if (op.kind === 'delete') {
      await deleteTurnMemoryVector(op.conversationId, op.turnId)
      return
    }
    await indexTurnMemory(
      op.conversationId,
      op.turn,
      op.chunkFileName,
      op.branchPath,
    )
  },
  onError: (e) => {
    // eslint-disable-next-line no-console
    console.warn('[memory-index] schedule failed:', e)
  },
})

/** Bumped on full reindex so in-flight per-turn embeds skip stale upserts. */
const memoryReindexEpoch = new Map<string, number>()

function bumpMemoryReindexEpoch(conversationId: string): number {
  const next = (memoryReindexEpoch.get(conversationId) ?? 0) + 1
  memoryReindexEpoch.set(conversationId, next)
  turnMemoryScheduler.clearPendingWhere((key) =>
    key.startsWith(`${conversationId}:`),
  )
  return next
}

/** 落盘后异步索引单轮（失败仅打日志） */
export function scheduleMemoryIndexUpsert(
  conversationId: string,
  turn: TurnRecord,
  chunkFileName: string,
  branchPath = '',
): void {
  turnMemoryScheduler.schedule({
    kind: 'upsert',
    conversationId,
    turn,
    chunkFileName,
    branchPath,
  })
}

export function scheduleMemoryIndexDelete(
  conversationId: string,
  turnId: string,
): void {
  turnMemoryScheduler.schedule({
    kind: 'delete',
    conversationId,
    turnId,
  })
}

async function markConversationMemoryEmbeddingModelIfChanged(
  conversationId: string,
  hybridFts: HybridFtsSettings,
  creds?: ResolvedEmbeddingCredentials,
): Promise<string> {
  const provider = creds ?? (await resolveEmbeddingApiCredentials(conversationId))
  const hybridFtsSpec = formatHybridFtsSpec(hybridFts)
  const idx = await readConversationIndex(conversationId)
  if (
    idx?.memoryEmbeddingModel === provider.embeddingModel &&
    idx?.memoryEmbeddingDimensions === provider.embeddingDimensions &&
    storedEmbeddingProfile(
      idx?.memoryEmbeddingProfile,
      idx?.memoryEmbeddingModel,
      idx?.memoryEmbeddingDimensions,
    ) === provider.embeddingProfile &&
    idx?.memoryHybridFtsProfile === hybridFtsSpec
  ) {
    return provider.embeddingModel
  }
  await updateConversationMemoryEmbeddingModel(
    conversationId,
    provider.embeddingModel,
    provider.embeddingDimensions,
    hybridFtsSpec,
    provider.embeddingProfile,
  )
  return provider.embeddingModel
}

async function embeddingProviderStillActive(
  conversationId: string,
  expected: ResolvedEmbeddingCredentials,
): Promise<boolean> {
  const current = await resolveEmbeddingApiCredentials(conversationId)
  return current.embeddingProfile === expected.embeddingProfile
}

async function hybridFtsSettingsStillActive(
  conversationId: string,
  expected: HybridFtsSettings,
): Promise<boolean> {
  const [index, global] = await Promise.all([
    readConversationIndex(conversationId),
    readGlobalHybridFtsSettings(),
  ])
  const current = resolveEffectiveHybridFtsSettings(
    global,
    parseHybridFtsSettingsStrict(index?.memoryHybridFts),
  )
  return formatHybridFtsSpec(current) === formatHybridFtsSpec(expected)
}

async function indexTurnMemory(
  conversationId: string,
  turn: TurnRecord,
  chunkFileName: string,
  branchPath: string,
): Promise<void> {
  const epochAtStart = memoryReindexEpoch.get(conversationId) ?? 0
  const idx = await readConversationIndex(conversationId)
  const global = await readGlobalMemorySettings()
  const effective = resolveMemorySettings(global, idx?.memorySettings)
  if (!effective.memoryEnabled) return
  const globalHybridFts = await readGlobalHybridFtsSettings()
  const effectiveHybridFts = resolveEffectiveHybridFtsSettings(
    globalHybridFts,
    parseHybridFtsSettingsStrict(idx?.memoryHybridFts),
  )
  if (!conversationMemoryHybridFtsAllowsUse(idx, effectiveHybridFts)) {
    return
  }
  const corpusOptions = await resolveMemoryCorpusOptions(effective)
  const corpus = buildMemoryEmbeddingCorpus(turn, corpusOptions)
  if (!corpus.trim()) return
  let creds
  try {
    creds = await resolveEmbeddingApiCredentials(conversationId)
  } catch (e) {
    if (isApiCredentialError(e)) return
    throw e
  }
  if (
    idx?.memoryEmbeddingModel &&
    storedEmbeddingProfile(
      idx.memoryEmbeddingProfile,
      idx.memoryEmbeddingModel,
      idx.memoryEmbeddingDimensions,
    ) !== creds.embeddingProfile
  ) {
    return
  }
  const emb = await createEmbeddingWithCredentials(creds, corpus)
  if ('error' in emb) return
  if (!(await embeddingProviderStillActive(conversationId, creds))) return
  if (!(await hybridFtsSettingsStillActive(conversationId, effectiveHybridFts))) return
  if ((memoryReindexEpoch.get(conversationId) ?? 0) !== epochAtStart) return

  const loc = mainPathChunkLocation(chunkFileName)
  const resolvedBranch = branchPath.trim()
    ? normalizeBranchPath(branchPath)
    : loc.branchPath
  const resolvedChunk = loc.chunkFileName

  await upsertTurnMemoryRowsBatch(
    conversationId,
    [
      {
        turnId: turn.turnId,
        turnOrdinal: turn.turnOrdinal,
        branchPath: resolvedBranch,
        chunkFileName: resolvedChunk,
        corpus,
        vector: emb.vector,
      },
    ],
    effectiveHybridFts,
    {
      skipIf: () =>
        (memoryReindexEpoch.get(conversationId) ?? 0) !== epochAtStart,
    },
  )
  if ((memoryReindexEpoch.get(conversationId) ?? 0) !== epochAtStart) return
  if (!(await hybridFtsSettingsStillActive(conversationId, effectiveHybridFts))) return
  await markConversationMemoryEmbeddingModelIfChanged(
    conversationId,
    effectiveHybridFts,
    creds,
  )
}

/** 重建当前会话全部 turn 的远期记忆向量索引，并同步绑定资料库 */
export async function reindexConversationMemory(
  conversationId: string,
  options?: { onProgress?: (progress: MemoryReindexProgress) => void },
): Promise<MemoryReindexResult | MemoryReindexError> {
  let creds: ResolvedEmbeddingCredentials
  try {
    creds = await resolveEmbeddingApiCredentials(conversationId)
  } catch (e) {
    if (isApiCredentialError(e)) {
      return { ok: false, error: e.code }
    }
    throw e
  }
  bumpMemoryReindexEpoch(conversationId)
  const plan = await planConversationMemoryReindex(conversationId)
  const total = plan.total
  let done = 0
  const tick = (
    stage: MemoryReindexProgress['stage'],
    stageDone?: number,
    stageTotal?: number,
  ) => {
    options?.onProgress?.({ done, total, stage, stageDone, stageTotal })
  }
  tick('planning', 0, total)

  const {
    embeddingModel,
    embeddingDimensions,
    embeddingProfile,
  } = creds
  const idx = await readConversationIndex(conversationId)
  const lorebookIds = lorebookIdsFromIndex(idx)
  const globalMemory = await readGlobalMemorySettings()
  const effectiveMemory = resolveMemorySettings(globalMemory, idx?.memorySettings)
  const globalHybridFts = await readGlobalHybridFtsSettings()
  const effectiveHybridFts = resolveEffectiveHybridFtsSettings(
    globalHybridFts,
    parseHybridFtsSettingsStrict(idx?.memoryHybridFts),
  )
  const hybridFtsSpec = formatHybridFtsSpec(effectiveHybridFts)
  const corpusOptions = await resolveMemoryCorpusOptions(effectiveMemory)

  type PendingTurn = {
    key: string
    corpus: string
    row: Omit<TurnMemoryRow, 'vector' | 'corpus'>
  }
  const pending: PendingTurn[] = []

  const locations = await enumerateAllChunkChains(conversationId)
  let scannedLocations = 0
  for (const loc of locations) {
    const chunk = await readChunkFileAt(
      conversationId,
      loc.branchPath,
      loc.chunkFileName,
    )
    const turns = filterEmbeddableTurns(chunk?.turns ?? [], corpusOptions)
    for (const turn of turns) {
      const corpus = buildMemoryEmbeddingCorpus(turn, corpusOptions)
      pending.push({
        key: turn.turnId,
        corpus,
        row: {
          turnId: turn.turnId,
          turnOrdinal: turn.turnOrdinal,
          branchPath: loc.branchPath,
          chunkFileName: loc.chunkFileName,
        },
      })
    }
    scannedLocations += 1
    tick('collecting_turns', scannedLocations, locations.length)
  }

  let indexed = 0
  let wroteRebuildTable = false
  let committed = false
  const windowSize = await resolveConversationChunkTurnsPerFile(conversationId)
  const windows = sliceMemoryReindexWindows(pending, windowSize)
  let reportedTurnEmbeddings = 0

  try {
    await discardTurnMemoryRebuild(conversationId)

    for (const window of windows) {
      let windowCompleted = 0
      const embedBatch = await embedTextsInBatches(
        creds,
        window.map((p) => ({ key: p.key, text: p.corpus })),
        {
          onProgress: (progress) => {
            const delta = progress.completedItems - windowCompleted
            windowCompleted = progress.completedItems
            done += delta
            reportedTurnEmbeddings += delta
            tick('embedding_turns', reportedTurnEmbeddings, pending.length)
          },
        },
      )
      if (!isEmbeddingBatchOk(embedBatch)) {
        return {
          ok: false,
          error: embedBatch.error,
          detail: embedBatch.detail,
        }
      }

      const windowRows: TurnMemoryRow[] = []
      for (const item of window) {
        const vector = embedBatch.vectors.get(item.key)
        if (!vector?.length) continue
        windowRows.push({ ...item.row, corpus: item.corpus, vector })
      }
      embedBatch.vectors.clear()

      if (!(await embeddingProviderStillActive(conversationId, creds))) {
        return { ok: false, error: 'Embedding Provider 已变更，请重新开始重建' }
      }
      if (!(await hybridFtsSettingsStillActive(conversationId, effectiveHybridFts))) {
        return { ok: false, error: 'Hybrid FTS 设置已变更，请重新开始重建' }
      }

      if (windowRows.length > 0) {
        tick('writing_turns', indexed, pending.length)
        await writeTurnMemoryRebuildWindow(
          conversationId,
          windowRows,
          effectiveHybridFts,
        )
        wroteRebuildTable = true
        indexed += windowRows.length
        tick('writing_turns', indexed, pending.length)
      }
    }

    if (!(await embeddingProviderStillActive(conversationId, creds))) {
      return { ok: false, error: 'Embedding Provider 已变更，请重新开始重建' }
    }
    if (!(await hybridFtsSettingsStillActive(conversationId, effectiveHybridFts))) {
      return { ok: false, error: 'Hybrid FTS 设置已变更，请重新开始重建' }
    }

    if (wroteRebuildTable) {
      await commitTurnMemoryRebuild(conversationId)
    } else {
      await deleteConversationMemoryIndex(conversationId)
    }
    committed = true
  } finally {
    if (!committed) {
      await discardTurnMemoryRebuild(conversationId).catch(() => undefined)
    }
  }

  const rebuildTargetRows = await resolveConversationChunkTurnsPerFile(
    conversationId,
  )
  await optimizeConversationMemoryTable(
    conversationId,
    effectiveHybridFts,
    rebuildTargetRows,
  ).catch((e) => {
    // Optimize is a compaction hint after full replacement; do not fail rebuild
    // if Lance cannot optimize a specific table on this platform/data shape.
    // eslint-disable-next-line no-console
    console.warn('[memory-index] optimize after rebuild failed:', e)
  })

  let lorebooksReindexed = 0
  let lorebookEntriesIndexed = 0
  if (lorebookIds.length > 0) {
    if (!(await embeddingProviderStillActive(conversationId, creds))) {
      return { ok: false, error: 'Embedding Provider 已变更，请重新开始重建' }
    }
    let reportedLoreEntries = 0
    const loreResult = await reindexLorebooksByIds(lorebookIds, creds, {
      onEntryDone: () => {
        done += 1
        reportedLoreEntries += 1
        tick('embedding_lorebooks', reportedLoreEntries, plan.loreEntries)
      },
    })
    if ('error' in loreResult) {
      const detail = [
        loreResult.detail,
        loreResult.lorebookId ? `lorebookId=${loreResult.lorebookId}` : '',
      ]
        .filter((x) => x && x.length > 0)
        .join(' ')
      return {
        ok: false,
        error: loreResult.error,
        detail: detail || undefined,
      }
    }
    lorebooksReindexed = loreResult.lorebooksReindexed
    lorebookEntriesIndexed = loreResult.lorebookEntriesIndexed
  }

  tick('finalizing', total, total)
  if (!(await embeddingProviderStillActive(conversationId, creds))) {
    return { ok: false, error: 'Embedding Provider 已变更，请重新开始重建' }
  }
  if (!(await hybridFtsSettingsStillActive(conversationId, effectiveHybridFts))) {
    return { ok: false, error: 'Hybrid FTS 设置已变更，请重新开始重建' }
  }
  await updateConversationMemoryEmbeddingModel(
    conversationId,
    embeddingModel,
    embeddingDimensions,
    hybridFtsSpec,
    embeddingProfile,
  )
  return {
    ok: true,
    indexed,
    embeddingModel,
    embeddingProfile,
    hybridFtsSpec,
    lorebooksReindexed,
    lorebookEntriesIndexed,
  }
}
