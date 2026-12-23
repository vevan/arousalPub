import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { Index, MatchQuery, rerankers, type Table } from '@lancedb/lancedb'
import {
  formatHybridFtsSpec,
  normalizeHybridFtsDictVariant,
  normalizeHybridFtsSettings,
  type HybridFtsDictVariant,
  type HybridFtsProfile,
  type HybridFtsSettings,
} from './hybrid-fts-settings.js'
import {
  languageModelHomeForSettings,
  prepareHybridFtsSettings,
} from './hybrid-fts-dict.js'
import { withLanceLanguageModelHome } from './lance-language-model-context.js'

/** Memory Lance 表 FTS 列 */
export const MEMORY_FTS_COLUMN = 'corpus'

/** 资料库 vector Lance 表 FTS 列 */
export const LORE_FTS_COLUMN = 'text'

export const HYBRID_FTS_PROFILE_STAMP = '.hybrid-fts-profile.json'

/** Lance FTS 戳记版本；变更索引选项（如 withPosition）时递增以触发重建 */
const HYBRID_FTS_INDEX_STAMP_REVISION = 'pos2'

function formatHybridFtsIndexStamp(settings: HybridFtsSettings): string {
  return `${formatHybridFtsSpec(settings)}@${HYBRID_FTS_INDEX_STAMP_REVISION}`
}

/** 中文（及中英混排）BM25：字符 n-gram，不用 English stemming */
export function chineseFtsIndexOptions() {
  return ftsIndexOptionsForProfile('zh-ngram')
}

export function ftsIndexOptionsForProfile(
  profile: HybridFtsProfile,
  dictVariant?: HybridFtsDictVariant | null,
) {
  switch (profile) {
    case 'en':
      return {
        withPosition: true,
        baseTokenizer: 'simple' as const,
        language: 'English' as const,
        lowercase: true,
        stem: true,
        removeStopWords: true,
        asciiFolding: true,
      }
    case 'zh-jieba':
      return {
        withPosition: true,
        baseTokenizer: 'jieba/default' as const,
        stem: false,
        removeStopWords: false,
        lowercase: false,
        asciiFolding: false,
      }
    case 'lindera': {
      const kind = normalizeHybridFtsDictVariant(dictVariant, 'lindera')
      return {
        withPosition: true,
        baseTokenizer: `lindera/${kind}` as const,
        stem: false,
        removeStopWords: false,
        lowercase: false,
        asciiFolding: false,
      }
    }
    case 'icu':
      return {
        withPosition: true,
        baseTokenizer: 'icu' as const,
        stem: false,
        removeStopWords: false,
        lowercase: false,
        asciiFolding: false,
      }
    case 'zh-ngram':
    default:
      return {
        // Lance 0.42.1 rejects ngram + withPosition; ngram positions are unused by MatchQuery.
        withPosition: false,
        baseTokenizer: 'ngram' as const,
        ngramMinLength: 2,
        ngramMaxLength: 3,
        lowercase: false,
        stem: false,
        removeStopWords: false,
        asciiFolding: false,
      }
  }
}

type LanceFtsConfig = Parameters<typeof Index.fts>[0]

/** 将用户 Hybrid FTS 设置映射为 Lance `Index.fts` 配置。 */
export function toLanceFtsConfig(settings: HybridFtsSettings | HybridFtsProfile): LanceFtsConfig {
  if (typeof settings === 'string') {
    return ftsIndexOptionsForProfile(settings) as LanceFtsConfig
  }
  const n = normalizeHybridFtsSettings(settings)
  return ftsIndexOptionsForProfile(n.profile, n.dictVariant) as LanceFtsConfig
}

let rrfRerankerPromise: Promise<rerankers.RRFReranker> | null = null

function sharedRrfReranker(): Promise<rerankers.RRFReranker> {
  if (!rrfRerankerPromise) {
    rrfRerankerPromise = rerankers.RRFReranker.create()
  }
  return rrfRerankerPromise
}

export async function tableHasFtsIndex(
  table: Table,
  column: string,
): Promise<boolean> {
  const indices = await table.listIndices()
  return indices.some(
    (idx) =>
      idx.indexType === 'FTS' &&
      Array.isArray(idx.columns) &&
      idx.columns.includes(column),
  )
}

/** zh-jieba 等需词典的分词器：在 Lance 操作前注入 LANCE_LANGUAGE_MODEL_HOME */
export async function withHybridFtsSettingsContext<T>(
  userId: string,
  settings: HybridFtsSettings,
  fn: () => Promise<T>,
): Promise<T> {
  const normalized = normalizeHybridFtsSettings(settings)
  const languageModelHome = languageModelHomeForSettings(userId, normalized)
  return withLanceLanguageModelHome(languageModelHome, fn)
}

function hybridFtsProfileStampPath(stampDir: string): string {
  return path.join(stampDir, HYBRID_FTS_PROFILE_STAMP)
}

async function readHybridFtsSpecStamp(stampDir: string): Promise<string | null> {
  const stampPath = hybridFtsProfileStampPath(stampDir)
  if (!existsSync(stampPath)) return null
  try {
    const raw = JSON.parse(await readFile(stampPath, 'utf8')) as {
      spec?: unknown
      profile?: unknown
    }
    if (typeof raw.spec === 'string' && raw.spec.trim()) return raw.spec.trim()
    if (typeof raw.profile === 'string' && raw.profile.trim()) {
      return raw.profile.trim()
    }
  } catch {
    /* ignore */
  }
  return null
}

async function writeHybridFtsSpecStamp(
  stampDir: string,
  spec: string,
): Promise<void> {
  const stampPath = hybridFtsProfileStampPath(stampDir)
  await writeFile(stampPath, JSON.stringify({ spec }, null, 2), 'utf8')
}

/** 表重建或 bulk 写入后确保 BM25 FTS 索引存在且与 spec 一致 */
export async function ensureHybridFtsIndex(
  table: Table,
  column: string,
  settings: HybridFtsSettings,
  stampDir: string,
  userId: string,
): Promise<void> {
  const normalized = normalizeHybridFtsSettings(settings)
  const spec = formatHybridFtsIndexStamp(normalized)
  const created = await withHybridFtsSettingsContext(userId, normalized, async () => {
    const stamped = await readHybridFtsSpecStamp(stampDir)
    const hasFts = await tableHasFtsIndex(table, column)
    if (hasFts && stamped === spec) return false

    await prepareHybridFtsSettings(normalized, userId)
    await table.createIndex(column, {
      config: Index.fts(toLanceFtsConfig(normalized)),
      replace: true,
      waitTimeoutSeconds: 120,
    })
    return true
  })
  if (created) {
    await writeHybridFtsSpecStamp(stampDir, spec)
  }
}

export function hybridRelevanceScore(row: Record<string, unknown>): number {
  const rrf = Number(row._relevance_score)
  if (Number.isFinite(rrf)) return rrf
  const dist = Number(row._distance ?? 0)
  return 1 / (1 + dist)
}

/** 审计展示：RRF 融合分 vs 纯向量回退分（刻度不可直接比较） */
export function hybridScoreKind(
  row: Record<string, unknown>,
): 'rrf' | 'vector_fallback' {
  const rrf = Number(row._relevance_score)
  return Number.isFinite(rrf) ? 'rrf' : 'vector_fallback'
}

export interface LanceHybridSearchParams {
  table: Table
  queryVector: number[]
  queryText: string
  textColumn: string
  limit: number
  whereClause?: string
  /** zh-jieba 查询时传入用户词典根目录；其它分词器传 null */
  languageModelHome?: string | null
  /**
   * IVF_PQ refine 倍数；无向量索引时 Lance 忽略。
   * 知识库召回传 2 以校正 PQ 近似距离。
   */
  refineFactor?: number
}

/**
 * FTS + vector + RRF；失败或无 query 文本时回退纯向量检索。
 */
export async function runLanceHybridSearch(
  params: LanceHybridSearchParams,
): Promise<Record<string, unknown>[]> {
  const {
    table,
    queryVector,
    queryText,
    textColumn,
    limit,
    whereClause,
    languageModelHome = null,
    refineFactor,
  } = params
  if (!queryVector.length || limit < 1) return []

  const refine =
    typeof refineFactor === 'number' &&
    Number.isFinite(refineFactor) &&
    refineFactor >= 1
      ? Math.floor(refineFactor)
      : undefined

  const trimmedQuery = queryText.trim()
  if (trimmedQuery.length > 0) {
    try {
      const hybridHits = await withLanceLanguageModelHome(
        languageModelHome,
        async () => {
          if (!(await tableHasFtsIndex(table, textColumn))) {
            return null
          }
          const reranker = await sharedRrfReranker()
          let query = table.vectorSearch(queryVector)
          if (refine !== undefined) query = query.refineFactor(refine)
          query = query
            .fullTextSearch(new MatchQuery(trimmedQuery, textColumn))
            .rerank(reranker)
          if (whereClause) {
            query = query.where(whereClause)
          }
          return (await query.limit(limit).toArray()) as Record<string, unknown>[]
        },
      )
      if (hybridHits) return hybridHits
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[lance-hybrid-search] hybrid failed, falling back to vector:', e)
    }
  }

  let vectorQuery = table.vectorSearch(queryVector)
  if (refine !== undefined) vectorQuery = vectorQuery.refineFactor(refine)
  if (whereClause) {
    vectorQuery = vectorQuery.where(whereClause)
  }
  return (await vectorQuery.limit(limit).toArray()) as Record<string, unknown>[]
}
