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

/** 去掉 markdown 围栏，便于核对 repair 前后的字面量 */
function stripJsonMarkdownFence(raw: string): string {
  const text = raw.trim()
  const m = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return m?.[1]?.trim() ?? text
}

/**
 * 已闭合但仍会让 jsonrepair 发明值或改类型的输入。
 * 缺值、NaN/Infinity/undefined、前导零数字一律拒绝。
 */
export function hasUnsafeRepairSource(raw: string): boolean {
  const text = stripJsonMarkdownFence(raw)
  let inString = false
  let escape = false
  let quote: '"' | "'" | null = null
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
      if (ch === quote) {
        inString = false
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      quote = ch
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i++
      continue
    }
    if (ch === ':') {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j]!)) j++
      const next = text[j]
      if (next === undefined || next === ',' || next === '}' || next === ']') {
        return true
      }
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j]!)) j++
      const ident = text.slice(i, j)
      if (ident === 'NaN' || ident === 'Infinity' || ident === 'undefined') {
        return true
      }
      i = j - 1
      continue
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      let j = i
      if (text[j] === '-') j++
      const startDigits = j
      while (j < text.length && text[j]! >= '0' && text[j]! <= '9') j++
      const digits = text.slice(startDigits, j)
      if (digits.length > 1 && digits.startsWith('0')) return true
      i = j - 1
    }
  }
  return false
}

function literalKind(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/**
 * repair 后的值必须能被宽松解析核对：不得新增字段值，不得改变原字面量类型。
 * 宽松解析失败则拒绝 repair，避免 jsonrepair 独自猜测。
 */
export function repairPreservesLiteralSemantics(
  original: string,
  repaired: unknown,
): boolean {
  const expected = parseLenientJsonValue(stripJsonMarkdownFence(original))
  if (expected === undefined) return false
  return jsonValuesEqual(expected, repaired)
}

function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (literalKind(a) !== literalKind(b)) return false
  if (a === null || typeof a !== 'object') return Object.is(a, b)
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false
    }
    return a.every((item, i) => jsonValuesEqual(item, b[i]))
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const aKeys = Object.keys(ao)
  const bKeys = Object.keys(bo)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every(
    (k) => Object.prototype.hasOwnProperty.call(bo, k) && jsonValuesEqual(ao[k], bo[k]),
  )
}

/** 仅接受格式修复（尾逗号、单引号、无引号键、注释）；缺值或非法字面量失败 */
function parseLenientJsonValue(raw: string): unknown | undefined {
  const parser = new LenientJsonParser(raw)
  try {
    const value = parser.parseValue()
    parser.skipWsAndComments()
    if (!parser.eof()) return undefined
    return value
  } catch {
    return undefined
  }
}

class LenientJsonParser {
  private i = 0
  constructor(private readonly text: string) {}

  eof(): boolean {
    return this.i >= this.text.length
  }

  skipWsAndComments(): void {
    while (this.i < this.text.length) {
      const ch = this.text[this.i]!
      if (/\s/.test(ch)) {
        this.i++
        continue
      }
      if (ch === '/' && this.text[this.i + 1] === '/') {
        this.i += 2
        while (this.i < this.text.length && this.text[this.i] !== '\n') this.i++
        continue
      }
      if (ch === '/' && this.text[this.i + 1] === '*') {
        this.i += 2
        while (
          this.i < this.text.length &&
          !(this.text[this.i] === '*' && this.text[this.i + 1] === '/')
        ) {
          this.i++
        }
        this.i += 2
        continue
      }
      break
    }
  }

  parseValue(): unknown {
    this.skipWsAndComments()
    const ch = this.text[this.i]
    if (ch === '{') return this.parseObject()
    if (ch === '[') return this.parseArray()
    if (ch === '"' || ch === "'") return this.parseString(ch)
    if (ch === '-' || (ch !== undefined && ch >= '0' && ch <= '9')) {
      return this.parseNumber()
    }
    if (this.text.startsWith('true', this.i)) {
      this.i += 4
      return true
    }
    if (this.text.startsWith('false', this.i)) {
      this.i += 5
      return false
    }
    if (this.text.startsWith('null', this.i)) {
      this.i += 4
      return null
    }
    throw new Error('invalid')
  }

  private parseObject(): Record<string, unknown> {
    this.i++
    const out: Record<string, unknown> = {}
    this.skipWsAndComments()
    if (this.text[this.i] === '}') {
      this.i++
      return out
    }
    while (this.i < this.text.length) {
      this.skipWsAndComments()
      const key = this.parseKey()
      this.skipWsAndComments()
      if (this.text[this.i] !== ':') throw new Error('invalid')
      this.i++
      this.skipWsAndComments()
      const next = this.text[this.i]
      if (next === undefined || next === ',' || next === '}') {
        throw new Error('missing')
      }
      out[key] = this.parseValue()
      this.skipWsAndComments()
      if (this.text[this.i] === ',') {
        this.i++
        this.skipWsAndComments()
        if (this.text[this.i] === '}') {
          this.i++
          return out
        }
        continue
      }
      if (this.text[this.i] === '}') {
        this.i++
        return out
      }
      throw new Error('invalid')
    }
    throw new Error('invalid')
  }

  private parseArray(): unknown[] {
    this.i++
    const out: unknown[] = []
    this.skipWsAndComments()
    if (this.text[this.i] === ']') {
      this.i++
      return out
    }
    while (this.i < this.text.length) {
      out.push(this.parseValue())
      this.skipWsAndComments()
      if (this.text[this.i] === ',') {
        this.i++
        this.skipWsAndComments()
        if (this.text[this.i] === ']') {
          this.i++
          return out
        }
        continue
      }
      if (this.text[this.i] === ']') {
        this.i++
        return out
      }
      throw new Error('invalid')
    }
    throw new Error('invalid')
  }

  private parseKey(): string {
    this.skipWsAndComments()
    const ch = this.text[this.i]
    if (ch === '"' || ch === "'") return this.parseString(ch)
    if (ch !== undefined && /[A-Za-z_]/.test(ch)) {
      const start = this.i
      this.i++
      while (this.i < this.text.length && /[A-Za-z0-9_]/.test(this.text[this.i]!)) {
        this.i++
      }
      return this.text.slice(start, this.i)
    }
    throw new Error('invalid')
  }

  private parseString(quote: '"' | "'"): string {
    this.i++
    let out = ''
    while (this.i < this.text.length) {
      const ch = this.text[this.i]!
      if (ch === '\\') {
        const n = this.text[this.i + 1]
        if (n === undefined) throw new Error('invalid')
        const map: Record<string, string> = {
          '"': '"',
          "'": "'",
          '\\': '\\',
          '/': '/',
          b: '\b',
          f: '\f',
          n: '\n',
          r: '\r',
          t: '\t',
        }
        if (n === 'u') {
          const hex = this.text.slice(this.i + 2, this.i + 6)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error('invalid')
          out += String.fromCharCode(parseInt(hex, 16))
          this.i += 6
          continue
        }
        if (!(n in map)) throw new Error('invalid')
        out += map[n]
        this.i += 2
        continue
      }
      if (ch === quote) {
        this.i++
        return out
      }
      out += ch
      this.i++
    }
    throw new Error('invalid')
  }

  private parseNumber(): number {
    const start = this.i
    if (this.text[this.i] === '-') this.i++
    const digitStart = this.i
    if (this.text[this.i] === '0') {
      this.i++
      if (this.text[this.i] !== undefined && this.text[this.i]! >= '0' && this.text[this.i]! <= '9') {
        throw new Error('leading-zero')
      }
    } else {
      if (this.text[this.i] === undefined || this.text[this.i]! < '1' || this.text[this.i]! > '9') {
        throw new Error('invalid')
      }
      while (this.i < this.text.length && this.text[this.i]! >= '0' && this.text[this.i]! <= '9') {
        this.i++
      }
    }
    if (this.text[this.i] === '.') {
      this.i++
      const frac = this.i
      while (this.i < this.text.length && this.text[this.i]! >= '0' && this.text[this.i]! <= '9') {
        this.i++
      }
      if (this.i === frac) throw new Error('invalid')
    }
    if (this.text[this.i] === 'e' || this.text[this.i] === 'E') {
      this.i++
      if (this.text[this.i] === '+' || this.text[this.i] === '-') this.i++
      const exp = this.i
      while (this.i < this.text.length && this.text[this.i]! >= '0' && this.text[this.i]! <= '9') {
        this.i++
      }
      if (this.i === exp) throw new Error('invalid')
    }
    if (digitStart === this.i) throw new Error('invalid')
    const n = Number(this.text.slice(start, this.i))
    if (!Number.isFinite(n)) throw new Error('invalid')
    return n
  }
}

export type ParseTraceKeeperJsonOpts = {
  /**
   * LLM 产出路径：`JSON.parse` 失败后再用 jsonrepair 试一次。
   * 手动编辑 / sample 校验勿开（保持严格）。
   * 截断未闭合的输入不会 repair（避免静默写回残缺对象）。
   * repair 成功后还须保持原字面量：不得发明缺值、不得改类型。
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
    // 缺值 / NaN / undefined / 前导零：repair 会发明 null 或改类型，直接失败
    if (hasUnsafeRepairSource(text)) return null
    try {
      const repaired = jsonrepair(text)
      // repair 可能扩写；仍受同一体积上限约束
      if (!repaired.trim() || repaired.length > MAX_STATE_BYTES) return null
      parsed = JSON.parse(repaired)
      if (!repairPreservesLiteralSemantics(text, parsed)) return null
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
