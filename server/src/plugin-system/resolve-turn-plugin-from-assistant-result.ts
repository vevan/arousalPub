import type { TurnPluginEntry } from '../plugin-types.js'

export type ResolveTurnPluginEntriesFromAssistantResult =
  | TurnPluginEntry[]
  | null
  | {
      entries: TurnPluginEntry[] | null
      assistantContent?: string
    }

export function normalizeResolveTurnPluginEntriesFromAssistantResult(
  result: ResolveTurnPluginEntriesFromAssistantResult | unknown,
): {
  skip: boolean
  entries: TurnPluginEntry[]
  assistantContent?: string
} {
  if (result == null) return { skip: true, entries: [] }
  if (Array.isArray(result)) {
    return { skip: false, entries: result as TurnPluginEntry[] }
  }
  if (typeof result === 'object') {
    const rec = result as {
      entries?: unknown
      assistantContent?: unknown
    }
    const assistantContent =
      typeof rec.assistantContent === 'string' ? rec.assistantContent : undefined
    if (rec.entries == null) {
      return { skip: true, entries: [], assistantContent }
    }
    if (Array.isArray(rec.entries)) {
      return {
        skip: false,
        entries: rec.entries as TurnPluginEntry[],
        assistantContent,
      }
    }
  }
  return { skip: false, entries: [] }
}
