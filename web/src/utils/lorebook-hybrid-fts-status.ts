import { resolveEntryTriggerMode } from './lorebook-entry.js'
import {
  formatHybridFtsSpec,
  resolveEffectiveHybridFtsSettings,
  type HybridFtsSettings,
} from './hybrid-fts-settings.js'

export interface LorebookHybridFtsStaleInput {
  entries?: Array<{
    enabled: boolean
    constant: boolean
    triggerMode?: 'keyword' | 'constant' | 'vector'
    title: string
    content: string
  }>
  hybridFts?: HybridFtsSettings | null
  /**
   * `undefined`：本地新建、尚未从服务器取得戳记。
   * `null` / 空串：服务器确认尚无戳记。
   */
  builtHybridFtsSpec?: string | null
}

export function lorebookHasVectorEntries(lb: {
  entries?: LorebookHybridFtsStaleInput['entries']
}): boolean {
  return (lb.entries ?? []).some(
    (e) =>
      e.enabled &&
      resolveEntryTriggerMode(e) === 'vector' &&
      (e.title.trim().length > 0 || e.content.trim().length > 0),
  )
}

/**
 * 无向量条目时，服务器返回的空戳记不能当成「已确认缺索引」。
 * 否则新建资料库先保存空书、再改成向量召回时，会误报需要重建。
 */
export function normalizeClientBuiltHybridFtsSpec(
  spec: string | null | undefined,
  hasVectorEntries: boolean,
): string | null | undefined {
  if (spec === undefined) return undefined
  const trimmed = spec?.trim() || ''
  if (trimmed) return trimmed
  return hasVectorEntries ? null : undefined
}

/**
 * 按 built 戳记与当前生效配置比对。
 * 本地尚未取得戳记时不报过期；服务器确认缺戳记或戳记不一致时仍报过期。
 */
export function lorebookIsHybridFtsStale(
  lb: LorebookHybridFtsStaleInput,
  globalHybridFts: HybridFtsSettings,
): boolean {
  if (!lorebookHasVectorEntries(lb)) return false
  if (lb.builtHybridFtsSpec === undefined) return false
  const built = lb.builtHybridFtsSpec?.trim() || ''
  const effective = resolveEffectiveHybridFtsSettings(
    globalHybridFts,
    lb.hybridFts ?? null,
  )
  return !built || built !== formatHybridFtsSpec(effective)
}
