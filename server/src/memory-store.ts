import path from 'node:path'
import { access, rename, rm } from 'node:fs/promises'
import type { OptimizeOptions, OptimizeStats, Table } from '@lancedb/lancedb'
import { closeLanceDb, openLanceDb } from './lance-connection-pool.js'
import {
  listLanceTableNames,
  openLanceTableWithManifestMigration,
} from './lance-manifest-migrate.js'
import {
  buildAllowedBranchPathsWhereSql,
  normalizeBranchPath,
} from './chunk-path.js'
import { getUserDataDir } from './config.js'
import { languageModelHomeForSettings } from './hybrid-fts-dict.js'
import type { HybridFtsSettings } from './hybrid-fts-settings.js'
import {
  ensureHybridFtsIndex,
  hybridRelevanceScore,
  MEMORY_FTS_COLUMN,
  runLanceHybridSearch,
  withHybridFtsSettingsContext,
} from './lance-hybrid-search.js'
import {
  ensureScalarIndexes,
  MEMORY_SCALAR_INDEX_SPECS,
} from './lance-scalar-index.js'
import { getCurrentUserId } from './user-context.js'
import {
  isTurnIdNullable,
  readTurnMemoryRowsFromTable,
  rowsToTurnMemoryArrowTable,
  tableHasCorpusColumn,
  type TurnMemoryRow,
} from './turn-memory-arrow.js'

export type { TurnMemoryRow } from './turn-memory-arrow.js'

const TABLE_NAME = 'turn_memory'

const primaryKeyReady = new Set<string>()
const conversationMemoryChains = new Map<string, Promise<unknown>>()

function memoryConversationsDir(): string {
  return path.join(
    getUserDataDir(getCurrentUserId()),
    'memory',
    'conversations',
  )
}

function memoryDbUri(conversationId: string): string {
  return path.join(memoryConversationsDir(), conversationId)
}

/** 重建旁路目录：本地嵌入式 Lance 不支持 renameTable，成功后再整目录替换。 */
function rebuildMemoryDbUri(conversationId: string): string {
  return `${memoryDbUri(conversationId)}.rebuild`
}

function retiredMemoryDbUri(conversationId: string): string {
  return `${memoryDbUri(conversationId)}.__retired`
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

async function ensureMemoryLanceIndexesAt(
  uri: string,
  table: Table,
  settings: HybridFtsSettings,
): Promise<void> {
  const userId = getCurrentUserId()
  await withHybridFtsSettingsContext(userId, settings, async () => {
    await ensureHybridFtsIndex(
      table,
      MEMORY_FTS_COLUMN,
      settings,
      uri,
      userId,
    )
    await ensureScalarIndexes(table, MEMORY_SCALAR_INDEX_SPECS)
  })
}

async function ensureMemoryLanceIndexes(
  conversationId: string,
  table: Table,
  settings: HybridFtsSettings,
): Promise<void> {
  await ensureMemoryLanceIndexesAt(memoryDbUri(conversationId), table, settings)
}

async function withMemoryHybridFtsContext<T>(
  settings: HybridFtsSettings,
  fn: () => Promise<T>,
): Promise<T> {
  const userId = getCurrentUserId()
  return withHybridFtsSettingsContext(userId, settings, fn)
}

/**
 * 召回前检查标量索引时，Lance 的 listIndices 也会读取同表 FTS 统计；
 * zh-jieba 必须在对应词典上下文中执行，否则会回退到 AppData 默认目录。
 */
export async function ensureMemoryScalarIndexesForSearch(
  table: Table,
  userId: string,
  settings: HybridFtsSettings,
): Promise<void> {
  await withHybridFtsSettingsContext(userId, settings, async () => {
    await ensureScalarIndexes(table, MEMORY_SCALAR_INDEX_SPECS, { soft: true })
  })
}

function primaryKeyCacheKey(uri: string): string {
  return `${path.resolve(uri)}\0${TABLE_NAME}`
}

async function connectUri(uri: string) {
  return openLanceDb(uri)
}

async function recoverInterruptedMemorySwap(
  conversationId: string,
): Promise<void> {
  const live = memoryDbUri(conversationId)
  const retired = retiredMemoryDbUri(conversationId)
  if (await pathExists(live)) return
  if (!(await pathExists(retired))) return
  await rename(retired, live)
}

async function openTableAt(uri: string): Promise<Table | null> {
  const db = await connectUri(uri)
  const names = await listLanceTableNames(db, uri)
  if (!names.includes(TABLE_NAME)) return null
  return openLanceTableWithManifestMigration(db, TABLE_NAME, uri)
}

async function openMemoryTable(
  conversationId: string,
): Promise<Table | null> {
  await recoverInterruptedMemorySwap(conversationId)
  return openTableAt(memoryDbUri(conversationId))
}

async function ensureTurnIdPrimaryKeyAt(
  table: Table,
  uri: string,
): Promise<void> {
  const key = primaryKeyCacheKey(uri)
  if (primaryKeyReady.has(key)) return
  try {
    await table.setUnenforcedPrimaryKey('turnId')
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (!msg.includes('already set')) throw e
  }
  primaryKeyReady.add(key)
}

async function dropTableByName(
  conversationId: string,
  tableName: string,
): Promise<void> {
  const uri = memoryDbUri(conversationId)
  const db = await connectUri(uri)
  const names = await listLanceTableNames(db, uri)
  if (!names.includes(tableName)) return
  await db.dropTable(tableName)
  if (tableName === TABLE_NAME) {
    primaryKeyReady.delete(primaryKeyCacheKey(uri))
  }
}

async function migrateNullableTable(
  conversationId: string,
  table: Table,
): Promise<Table | null> {
  const rows = await readTurnMemoryRowsFromTable(table)
  await dropTableByName(conversationId, TABLE_NAME)
  if (rows.length === 0) return null
  return createTurnMemoryTable(conversationId, rows)
}

async function migrateMissingCorpusColumn(
  conversationId: string,
  table: Table,
  settings: HybridFtsSettings,
): Promise<Table | null> {
  if (await tableHasCorpusColumn(table)) return table
  const rows = await readTurnMemoryRowsFromTable(table)
  await dropTableByName(conversationId, TABLE_NAME)
  if (rows.length === 0) return null
  const withCorpus = rows.map((r) => ({ ...r, corpus: r.corpus || '' }))
  const recreated = await createTurnMemoryTable(conversationId, withCorpus)
  await ensureMemoryLanceIndexes(conversationId, recreated, settings)
  return recreated
}

async function ensureMergeReadyTable(
  conversationId: string,
  table: Table,
  settings: HybridFtsSettings,
): Promise<Table | null> {
  if (await isTurnIdNullable(table)) {
    return migrateNullableTable(conversationId, table)
  }
  const withCorpus = await migrateMissingCorpusColumn(
    conversationId,
    table,
    settings,
  )
  if (!withCorpus) return null
  await ensureTurnIdPrimaryKeyAt(withCorpus, memoryDbUri(conversationId))
  return withCorpus
}

async function createTurnMemoryTableAt(
  uri: string,
  rows: TurnMemoryRow[],
): Promise<Table> {
  if (rows.length === 0) {
    throw new Error('createTurnMemoryTable requires at least one row')
  }
  const db = await connectUri(uri)
  const arrowTable = rowsToTurnMemoryArrowTable(rows)
  const table = await db.createTable(TABLE_NAME, arrowTable)
  await ensureTurnIdPrimaryKeyAt(table, uri)
  return table
}

async function createTurnMemoryTable(
  conversationId: string,
  rows: TurnMemoryRow[],
): Promise<Table> {
  return createTurnMemoryTableAt(memoryDbUri(conversationId), rows)
}

function toSqlString(s: string): string {
  return s.replace(/'/g, "''")
}

export function runConversationMemoryTask<T>(
  conversationId: string,
  task: () => Promise<T>,
): Promise<T> {
  const prev = conversationMemoryChains.get(conversationId) ?? Promise.resolve()
  const run = prev.catch(() => undefined).then(task)
  const tracked = run
    .catch(() => undefined)
    .finally(() => {
      if (conversationMemoryChains.get(conversationId) === tracked) {
        conversationMemoryChains.delete(conversationId)
      }
    })
  conversationMemoryChains.set(conversationId, tracked)
  return run
}

export interface OptimizeTurnMemoryOptions {
  aggressiveCleanup?: boolean
  /** Lance compaction target rows per fragment; omit to keep the library default. */
  targetRowsPerFragment?: number
}

export function buildTurnMemoryOptimizeOptions(
  options?: OptimizeTurnMemoryOptions,
): Partial<OptimizeOptions> | undefined {
  const target = options?.targetRowsPerFragment
  const compactionOptions =
    typeof target === 'number' && Number.isSafeInteger(target) && target > 0
      ? { targetRowsPerFragment: target }
      : undefined
  const cleanupOlderThan =
    options?.aggressiveCleanup === true ? new Date() : undefined
  if (!compactionOptions && !cleanupOlderThan) return undefined
  return {
    ...(cleanupOlderThan ? { cleanupOlderThan } : {}),
    ...(compactionOptions ? { compactionOptions } : {}),
  }
}

export async function optimizeTurnMemoryTable(
  conversationId: string,
  settings: HybridFtsSettings,
  options?: OptimizeTurnMemoryOptions,
): Promise<OptimizeStats | null> {
  return runConversationMemoryTask(conversationId, () =>
    optimizeTurnMemoryTableUnsafe(conversationId, settings, options),
  )
}

async function optimizeTurnMemoryTableUnsafe(
  conversationId: string,
  settings: HybridFtsSettings,
  options?: OptimizeTurnMemoryOptions,
): Promise<OptimizeStats | null> {
  const uri = memoryDbUri(conversationId)
  const optimizeOptions = buildTurnMemoryOptimizeOptions(options)

  try {
    return await withMemoryHybridFtsContext(settings, async () => {
      const table = await openMemoryTable(conversationId)
      if (!table) return null
      return table.optimize(optimizeOptions)
    })
  } finally {
    closeLanceDb(uri)
  }
}

export interface UpsertTurnMemoryRowsBatchOptions {
  /** 全量重建时延后建 FTS，避免批间 mergeInsert 触碰 jieba 索引 */
  deferFts?: boolean
  /** Evaluated under the conversation memory lock; skip upsert when true */
  skipIf?: () => boolean
}

/** 批量 mergeInsert 到会话单表 turn_memory */
export async function upsertTurnMemoryRowsBatch(
  conversationId: string,
  rows: TurnMemoryRow[],
  settings: HybridFtsSettings,
  options?: UpsertTurnMemoryRowsBatchOptions,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    upsertTurnMemoryRowsBatchUnsafe(conversationId, rows, settings, options),
  )
}

async function upsertTurnMemoryRowsBatchUnsafe(
  conversationId: string,
  rows: TurnMemoryRow[],
  settings: HybridFtsSettings,
  options?: UpsertTurnMemoryRowsBatchOptions,
): Promise<void> {
  if (options?.skipIf?.()) return
  if (!rows.length) return
  const valid = rows.filter((r) => r.vector.length > 0)
  if (!valid.length) return

  let existing = await openMemoryTable(conversationId)
  if (existing) {
    existing = await ensureMergeReadyTable(conversationId, existing, settings)
  }
  if (!existing) {
    const table = await createTurnMemoryTable(conversationId, valid)
    if (!options?.deferFts) {
      await ensureMemoryLanceIndexes(conversationId, table, settings)
    } else {
      await ensureScalarIndexes(table, MEMORY_SCALAR_INDEX_SPECS)
    }
    return
  }
  await withMemoryHybridFtsContext(settings, async () => {
    await existing!
      .mergeInsert('turnId')
      .whenMatchedUpdateAll()
      .whenNotMatchedInsertAll()
      .execute(rowsToTurnMemoryArrowTable(valid))
  })
  // deferFts 只延后 FTS；scalar 与 FTS 无关，merge 后始终确保
  await ensureScalarIndexes(existing, MEMORY_SCALAR_INDEX_SPECS)
}

/** 弃用分支子树时删除对应 Lance 行（含嵌套 branchPath） */
export async function deleteTurnMemoryByBranchSubtree(
  conversationId: string,
  branchPath: string,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    deleteTurnMemoryByBranchSubtreeUnsafe(conversationId, branchPath),
  )
}

async function deleteTurnMemoryByBranchSubtreeUnsafe(
  conversationId: string,
  branchPath: string,
): Promise<void> {
  const bp = normalizeBranchPath(branchPath)
  if (!bp) return

  const table = await openMemoryTable(conversationId)
  if (!table) return
  // branchPath 为 bitmap 索引列，Lance 不支持 LIKE 前缀谓词；
  // 先枚举子树内实际存在的 branchPath，再按等值 IN 删除。
  const raw = (await table
    .query()
    .select(['branchPath'])
    .toArray()) as { branchPath?: unknown }[]
  const targets = new Set<string>()
  for (const r of raw) {
    const p = String(r.branchPath ?? '')
    if (p === bp || p.startsWith(`${bp}/`)) targets.add(p)
  }
  if (targets.size === 0) return
  const list = [...targets].map((p) => `'${toSqlString(p)}'`).join(', ')
  await table.delete(`branchPath IN (${list})`)
}

/** 读取 Lance turn_memory 全表行（测试 / 诊断） */
export async function readAllTurnMemoryRows(
  conversationId: string,
): Promise<TurnMemoryRow[]> {
  const table = await openMemoryTable(conversationId)
  if (!table) return []
  return readTurnMemoryRowsFromTable(table)
}

export async function deleteTurnMemoryVector(
  conversationId: string,
  turnId: string,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    deleteTurnMemoryVectorUnsafe(conversationId, turnId),
  )
}

async function deleteTurnMemoryVectorUnsafe(
  conversationId: string,
  turnId: string,
): Promise<void> {
  const id = turnId.trim()
  if (!id) return

  const table = await openMemoryTable(conversationId)
  if (!table) return
  await table.delete(`turnId = '${toSqlString(id)}'`)
}

/**
 * 全量替换 turn_memory（重建成功路径；调用方须已完成 embed）。
 * embed / API 失败时不应调用，以免清空旧索引。
 */
export async function replaceTurnMemoryIndex(
  conversationId: string,
  rows: TurnMemoryRow[],
  settings: HybridFtsSettings,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    replaceTurnMemoryIndexUnsafe(conversationId, rows, settings),
  )
}

async function replaceTurnMemoryIndexUnsafe(
  conversationId: string,
  rows: TurnMemoryRow[],
  settings: HybridFtsSettings,
): Promise<void> {
  await deleteConversationMemoryIndexUnsafe(conversationId)
  const valid = rows.filter((r) => r.vector.length > 0)
  if (!valid.length) return
  const table = await createTurnMemoryTable(conversationId, valid)
  await ensureMemoryLanceIndexes(conversationId, table, settings)
}

export async function deleteConversationMemoryIndex(
  conversationId: string,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    deleteConversationMemoryIndexUnsafe(conversationId),
  )
}

async function discardTurnMemoryRebuildUnsafe(
  conversationId: string,
): Promise<void> {
  const rebuildUri = rebuildMemoryDbUri(conversationId)
  primaryKeyReady.delete(primaryKeyCacheKey(rebuildUri))
  closeLanceDb(rebuildUri)
  await rm(rebuildUri, { recursive: true, force: true })
  await recoverInterruptedMemorySwap(conversationId)
}

async function deleteConversationMemoryIndexUnsafe(
  conversationId: string,
): Promise<void> {
  await discardTurnMemoryRebuildUnsafe(conversationId)
  const uri = memoryDbUri(conversationId)
  const retired = retiredMemoryDbUri(conversationId)
  primaryKeyReady.delete(primaryKeyCacheKey(uri))
  closeLanceDb(uri)
  await rm(uri, { recursive: true, force: true })
  await rm(retired, { recursive: true, force: true })
}

async function writeTurnMemoryRebuildWindowUnsafe(
  conversationId: string,
  rows: TurnMemoryRow[],
  settings: HybridFtsSettings,
): Promise<void> {
  const valid = rows.filter((r) => r.vector.length > 0)
  if (!valid.length) return

  const uri = rebuildMemoryDbUri(conversationId)
  let existing = await openTableAt(uri)
  if (!existing) {
    const table = await createTurnMemoryTableAt(uri, valid)
    await ensureMemoryLanceIndexesAt(uri, table, settings)
    return
  }
  await ensureTurnIdPrimaryKeyAt(existing, uri)
  await withMemoryHybridFtsContext(settings, async () => {
    await existing!
      .mergeInsert('turnId')
      .whenMatchedUpdateAll()
      .whenNotMatchedInsertAll()
      .execute(rowsToTurnMemoryArrowTable(valid))
  })
  await ensureScalarIndexes(existing, MEMORY_SCALAR_INDEX_SPECS)
}

async function commitTurnMemoryRebuildUnsafe(
  conversationId: string,
): Promise<void> {
  const live = memoryDbUri(conversationId)
  const rebuild = rebuildMemoryDbUri(conversationId)
  const retired = retiredMemoryDbUri(conversationId)

  closeLanceDb(live)
  closeLanceDb(rebuild)
  closeLanceDb(retired)
  primaryKeyReady.delete(primaryKeyCacheKey(live))
  primaryKeyReady.delete(primaryKeyCacheKey(rebuild))

  await recoverInterruptedMemorySwap(conversationId)

  if (!(await pathExists(rebuild))) {
    throw new Error('turn memory rebuild table is missing')
  }
  await rm(retired, { recursive: true, force: true })
  if (await pathExists(live)) {
    await rename(live, retired)
  }
  try {
    await rename(rebuild, live)
  } catch (e) {
    if ((await pathExists(retired)) && !(await pathExists(live))) {
      await rename(retired, live)
    }
    throw e
  }
  await rm(retired, { recursive: true, force: true })
}

/** 丢掉未完成的重建旁路表；旧索引保持可用。 */
export async function discardTurnMemoryRebuild(
  conversationId: string,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    discardTurnMemoryRebuildUnsafe(conversationId),
  )
}

/** 把一窗有效行写入旁路新表：首窗 createTable + 建索引，后续 mergeInsert。 */
export async function writeTurnMemoryRebuildWindow(
  conversationId: string,
  rows: TurnMemoryRow[],
  settings: HybridFtsSettings,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    writeTurnMemoryRebuildWindowUnsafe(conversationId, rows, settings),
  )
}

/** 全部窗口成功后，用旁路新表替换旧表。 */
export async function commitTurnMemoryRebuild(
  conversationId: string,
): Promise<void> {
  await runConversationMemoryTask(conversationId, () =>
    commitTurnMemoryRebuildUnsafe(conversationId),
  )
}

export interface MemorySearchHit {
  turnId: string
  turnOrdinal: number
  branchPath: string
  chunkFileName: string
  score: number
}

/** Lance vectorSearch 预过滤 SQL（分支链 + 排除近期 history ordinal） */
export function buildMemoryVectorSearchWhereClause(
  allowedBranchPaths: Set<string> | undefined,
  maxOrdinalExclusive: number | undefined,
): string | undefined {
  const parts: string[] = []
  const branchWhere = buildAllowedBranchPathsWhereSql(allowedBranchPaths)
  if (branchWhere) parts.push(branchWhere)
  if (
    typeof maxOrdinalExclusive === 'number' &&
    !Number.isNaN(maxOrdinalExclusive)
  ) {
    parts.push(`turnOrdinal < ${maxOrdinalExclusive}`)
  }
  if (parts.length === 0) return undefined
  return parts.join(' AND ')
}

function collectSearchHits(
  raw: Record<string, unknown>[],
  excludeTurnIds: Set<string>,
  maxOrdinalExclusive: number | undefined,
  allowedBranchPaths: Set<string> | undefined,
  out: MemorySearchHit[],
  topK: number,
): void {
  for (const row of raw) {
    const turnId = String(row.turnId ?? '')
    if (!turnId || turnId === '__seed__' || excludeTurnIds.has(turnId)) {
      continue
    }
    const branchPath = String(row.branchPath ?? '')
    if (
      allowedBranchPaths &&
      allowedBranchPaths.size > 0 &&
      !allowedBranchPaths.has(branchPath)
    ) {
      continue
    }
    const turnOrdinal = Number(row.turnOrdinal ?? 0)
    if (
      typeof maxOrdinalExclusive === 'number' &&
      !Number.isNaN(maxOrdinalExclusive) &&
      turnOrdinal >= maxOrdinalExclusive
    ) {
      continue
    }
    const chunkFileName = String(row.chunkFileName ?? '')
    if (!chunkFileName) continue
    out.push({
      turnId,
      turnOrdinal,
      branchPath,
      chunkFileName,
      score: hybridRelevanceScore(row),
    })
    if (out.length >= topK * 8) break
  }
}

/** 单测 / 集成辅助：内存侧 branchPath 兜底过滤（与 Lance `.where` 语义一致） */
export function filterMemorySearchRawRows(
  raw: Record<string, unknown>[],
  params: {
    excludeTurnIds?: Set<string>
    maxOrdinalExclusive?: number
    allowedBranchPaths?: Set<string>
    topK?: number
  } = {},
): MemorySearchHit[] {
  const out: MemorySearchHit[] = []
  collectSearchHits(
    raw,
    params.excludeTurnIds ?? new Set(),
    params.maxOrdinalExclusive,
    params.allowedBranchPaths,
    out,
    params.topK ?? 20,
  )
  return out
}

/** 单表 hybrid TopK（Memory v2）；与 replace/rm/upsert 同会话串行 */
export async function searchTurnMemoryVectors(
  conversationId: string,
  queryVector: number[],
  queryText: string,
  settings: HybridFtsSettings,
  topK: number,
  excludeTurnIds: Set<string> = new Set(),
  maxOrdinalExclusive?: number,
  allowedBranchPaths?: Set<string>,
): Promise<MemorySearchHit[]> {
  if (!queryVector.length || topK < 1) return []
  return runConversationMemoryTask(conversationId, () =>
    searchTurnMemoryVectorsUnsafe(
      conversationId,
      queryVector,
      queryText,
      settings,
      topK,
      excludeTurnIds,
      maxOrdinalExclusive,
      allowedBranchPaths,
    ),
  )
}

async function searchTurnMemoryVectorsUnsafe(
  conversationId: string,
  queryVector: number[],
  queryText: string,
  settings: HybridFtsSettings,
  topK: number,
  excludeTurnIds: Set<string>,
  maxOrdinalExclusive?: number,
  allowedBranchPaths?: Set<string>,
): Promise<MemorySearchHit[]> {
  const k = Math.min(64, Math.max(topK * 3, topK))

  const table = await openMemoryTable(conversationId)
  if (!table) return []
  const userId = getCurrentUserId()
  await ensureMemoryScalarIndexesForSearch(table, userId, settings)

  const whereClause = buildMemoryVectorSearchWhereClause(
    allowedBranchPaths,
    maxOrdinalExclusive,
  )
  const raw = await runLanceHybridSearch({
    table,
    queryVector,
    queryText,
    textColumn: MEMORY_FTS_COLUMN,
    limit: k,
    whereClause,
    languageModelHome: languageModelHomeForSettings(userId, settings),
  })
  const hits: MemorySearchHit[] = []
  collectSearchHits(
    raw as Record<string, unknown>[],
    excludeTurnIds,
    maxOrdinalExclusive,
    allowedBranchPaths,
    hits,
    topK,
  )

  hits.sort((a, b) => b.score - a.score)
  const seen = new Set<string>()
  const merged: MemorySearchHit[] = []
  for (const h of hits) {
    if (seen.has(h.turnId)) continue
    seen.add(h.turnId)
    merged.push(h)
    if (merged.length >= topK) break
  }
  return merged
}
