import { jsonrepair } from 'jsonrepair'
import { BLOCK_TAG, MAX_STATE_BYTES } from './constants.js'

const BLOCK_RE = new RegExp(
  `<${BLOCK_TAG}>\\s*([\\s\\S]*?)\\s*<\\/${BLOCK_TAG}>`,
  'gi',
)

function weakValidateState(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return true
}

/**
 * 粗判 JSON 文本是否因截断而未闭合（字符串未结束，或 {} / [] 深度 > 0）。
 * 用于拒绝 jsonrepair 把残缺输出「补全」成成功结果。
 */
export function isTruncatedJsonText(raw: string): boolean {
  const text = raw.trim()
  if (!text) return true
  let depth = 0
  let inString = false
  let escape = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inString) {
      if (escape) {
        escape = false
        continue
      }
      if (ch === '\\') {
        escape = true
        continue
      }
      if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') {
      depth++
      continue
    }
    if (ch === '}' || ch === ']') {
      depth--
      if (depth < 0) return true
    }
  }
  return inString || escape || depth !== 0
}

export type ParseTraceKeeperJsonOpts = {
  /**
   * LLM 产出路径：`JSON.parse` 失败后再用 jsonrepair 试一次。
   * 手动编辑 / sample 校验勿开（保持严格）。
   * 截断未闭合的输入不会 repair（避免静默写回残缺对象）。
   */
  repair?: boolean
}

export function parseTraceKeeperJson(
  raw: string,
  opts?: ParseTraceKeeperJsonOpts,
): Record<string, unknown> | null {
  const text = raw.trim()
  if (!text || text.length > MAX_STATE_BYTES) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    if (opts?.repair !== true) return null
    // 截断残片被 jsonrepair 补成 {} / 半截对象会静默覆盖旧 state
    if (isTruncatedJsonText(text)) return null
    try {
      const repaired = jsonrepair(text)
      // repair 可能扩写；仍受同一体积上限约束
      if (!repaired.trim() || repaired.length > MAX_STATE_BYTES) return null
      parsed = JSON.parse(repaired)
    } catch {
      return null
    }
  }

  return weakValidateState(parsed) ? parsed : null
}

/**
 * Together / Separate / 侧栏诊断用。
 * @param repair 来自全局设置 `repairLlmJson`；为 false 时等同严格 JSON.parse
 */
export function parseLlmTraceKeeperJson(
  raw: string,
  repair = true,
): Record<string, unknown> | null {
  return parseTraceKeeperJson(raw, { repair: repair === true })
}

/** 校验手动 patch / 编辑写回的 state（字符串或对象）；严格 JSON，不做 repair */
export function normalizePatchState(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'string') {
    return parseTraceKeeperJson(raw)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const text = JSON.stringify(raw)
  if (!text || text.length > MAX_STATE_BYTES) return null
  return raw as Record<string, unknown>
}

export function stripTraceKeeperBlocks(assistantContent: string): string {
  return assistantContent.replace(BLOCK_RE, '').trim()
}

export function formatTraceKeeperBlock(state: Record<string, unknown>): string {
  return `<${BLOCK_TAG}>${JSON.stringify(state)}</${BLOCK_TAG}>`
}

/** 去掉已有 trace 块后追加新块，供 Separate / 手动编辑写回 assistant 正文 */
export function upsertTraceKeeperBlockInAssistant(
  assistantContent: string,
  state: Record<string, unknown>,
): string {
  const narrative = stripTraceKeeperBlocks(assistantContent).trimEnd()
  const block = formatTraceKeeperBlock(state)
  if (!narrative) return block
  return `${narrative}\n\n${block}`
}

/** 取助手正文中最后一个有效 trace 块（LLM；repair 由全局设置决定） */
export function extractTraceKeeperState(
  assistantContent: string,
  opts?: { repair?: boolean },
): Record<string, unknown> | null {
  const content = assistantContent.trim()
  if (!content) return null
  const repair = opts?.repair !== false
  let last: Record<string, unknown> | null = null
  for (const match of content.matchAll(BLOCK_RE)) {
    const inner = typeof match[1] === 'string' ? match[1] : ''
    const state = parseLlmTraceKeeperJson(inner, repair)
    if (state) last = state
  }
  return last
}

export type InspectAssistantTraceJson =
  | { status: 'ok' }
  | { status: 'invalid'; repairable: boolean; repairedContent?: string }

/**
 * 正文编辑前检查：无块或全部非空块均可严格解析 → ok。
 * 否则 invalid；repair 开启且每个坏块都可 repair 时给出 repairedContent。
 */
export function inspectAssistantTraceJson(
  assistantContent: string,
  repairEnabled: boolean,
): InspectAssistantTraceJson {
  const content = assistantContent
  BLOCK_RE.lastIndex = 0
  const matches = [...content.matchAll(BLOCK_RE)]
  if (matches.length === 0) return { status: 'ok' }

  let sawInvalid = false
  let allRepairable = true
  for (const match of matches) {
    const inner = typeof match[1] === 'string' ? match[1] : ''
    if (!inner.trim()) continue
    if (parseTraceKeeperJson(inner)) continue
    sawInvalid = true
    if (!repairEnabled || !parseLlmTraceKeeperJson(inner, true)) {
      allRepairable = false
    }
  }
  if (!sawInvalid) return { status: 'ok' }
  if (!repairEnabled || !allRepairable) {
    return { status: 'invalid', repairable: false }
  }
  const repaired = rewriteAssistantTraceBlocks(content, true)
  if (!repaired.state) return { status: 'invalid', repairable: false }
  return {
    status: 'invalid',
    repairable: true,
    repairedContent: repaired.content,
  }
}

/** 按 repair 解析并在成功时把块改写成 canonical JSON，使正文与快照同源 */
export function rewriteAssistantTraceBlocks(
  assistantContent: string,
  repair: boolean,
): { content: string; state: Record<string, unknown> | null } {
  let last: Record<string, unknown> | null = null
  let sawInvalid = false
  BLOCK_RE.lastIndex = 0
  const content = assistantContent.replace(BLOCK_RE, (full, inner: string) => {
    const raw = typeof inner === 'string' ? inner : ''
    if (!raw.trim()) return full
    const strict = parseTraceKeeperJson(raw)
    if (strict) {
      last = strict
      return full
    }
    if (!repair) {
      sawInvalid = true
      return full
    }
    const state = parseLlmTraceKeeperJson(raw, true)
    if (!state) {
      sawInvalid = true
      return full
    }
    last = state
    return formatTraceKeeperBlock(state)
  })
  return { content, state: sawInvalid ? null : last }
}

export type AssistantTraceDiagnosis =
  | { kind: 'no_block' }
  | { kind: 'empty_block' }
  | { kind: 'json_parse_failed'; detail?: string }
  | { kind: 'valid_json' }

function lastJsonParseError(raw: string): string | undefined {
  const text = raw.trim()
  if (!text) return undefined
  try {
    JSON.parse(text)
    return undefined
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return msg.length > 200 ? `${msg.slice(0, 200)}…` : msg
  }
}

/** 当前轮侧栏空态：诊断 active receive 正文（不落盘、不作 state fallback） */
export function diagnoseAssistantTrace(
  assistantContent: string,
  opts?: { repair?: boolean },
): AssistantTraceDiagnosis {
  const content = assistantContent.trim()
  if (!content) return { kind: 'no_block' }
  const repair = opts?.repair !== false

  BLOCK_RE.lastIndex = 0
  const blocks: string[] = []
  for (const match of content.matchAll(BLOCK_RE)) {
    blocks.push(typeof match[1] === 'string' ? match[1] : '')
  }
  if (blocks.length === 0) return { kind: 'no_block' }

  let sawNonEmpty = false
  let lastParseDetail: string | undefined
  let sawInvalid = false
  for (const inner of blocks) {
    if (!inner.trim()) continue
    sawNonEmpty = true
    const state = parseLlmTraceKeeperJson(inner, repair)
    if (state) continue
    sawInvalid = true
    lastParseDetail = lastJsonParseError(inner)
  }

  if (!sawNonEmpty) return { kind: 'empty_block' }
  if (sawInvalid) return { kind: 'json_parse_failed', detail: lastParseDetail }
  return { kind: 'valid_json' }
}
