import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  diagnoseAssistantTrace,
  extractTraceKeeperState,
  inspectAssistantTraceJson,
  normalizePatchState,
  parseLlmTraceKeeperJson,
  parseTraceKeeperJson,
  rewriteAssistantTraceBlocks,
  upsertTraceKeeperBlockInAssistant,
} from '../src/parse-block.js'

describe('parseTraceKeeperJson', () => {
  it('parses strict valid object', () => {
    assert.deepEqual(parseTraceKeeperJson('{"x":1}'), { x: 1 })
  })

  it('rejects trailing comma without repair', () => {
    assert.equal(parseTraceKeeperJson('{"x":1,}'), null)
  })

  it('repairs trailing comma when repair:true', () => {
    assert.deepEqual(parseTraceKeeperJson('{"x":1,}', { repair: true }), {
      x: 1,
    })
  })

  it('parseLlmTraceKeeperJson enables repair by default', () => {
    assert.deepEqual(parseLlmTraceKeeperJson('{"x":1,}'), { x: 1 })
  })

  it('parseLlmTraceKeeperJson respects repair:false', () => {
    assert.equal(parseLlmTraceKeeperJson('{"x":1,}', false), null)
  })

  it('rejects unrepairable garbage even with repair', () => {
    assert.equal(parseLlmTraceKeeperJson('{not json}'), null)
  })

  it('rejects truncated JSON even with repair', () => {
    assert.equal(parseLlmTraceKeeperJson('{"scene":{"location":"ro'), null)
    assert.equal(parseLlmTraceKeeperJson('{'), null)
    assert.equal(parseLlmTraceKeeperJson('{"x":"ab'), null)
    assert.equal(parseLlmTraceKeeperJson('{"items":[1,2,3}'), null)
    assert.equal(parseLlmTraceKeeperJson('{"note":"hello}'), null)
  })

  it('rejects repair that invents missing values or changes literal types', () => {
    assert.equal(parseLlmTraceKeeperJson('{"hp": 10, "max": }'), null)
    assert.equal(parseLlmTraceKeeperJson('{"a":1, "b":}'), null)
    assert.equal(parseLlmTraceKeeperJson('{"x": 01}'), null)
    assert.equal(parseLlmTraceKeeperJson('{"a": NaN}'), null)
    assert.equal(parseLlmTraceKeeperJson('{"a": undefined}'), null)
  })

  it('still repairs format-only JSON without changing values', () => {
    assert.deepEqual(parseLlmTraceKeeperJson('{a:1}'), { a: 1 })
    assert.deepEqual(parseLlmTraceKeeperJson('```json\n{"a":1}\n```'), { a: 1 })
  })

  it('rejects arrays and non-objects', () => {
    assert.equal(parseLlmTraceKeeperJson('[1]'), null)
    assert.equal(parseLlmTraceKeeperJson('"x"'), null)
  })

  it('rejects input over MAX_STATE_BYTES before repair', () => {
    // 超大输入在 repair 前就被 trim 体积门挡住
    const huge = `{"x":"${'a'.repeat(70_000)}"}`
    assert.equal(parseLlmTraceKeeperJson(huge), null)
  })
})

describe('normalizePatchState', () => {
  it('stays strict: no jsonrepair on manual string', () => {
    assert.equal(normalizePatchState('{"x":1,}'), null)
    assert.deepEqual(normalizePatchState('{"x":1}'), { x: 1 })
  })
})

describe('diagnoseAssistantTrace', () => {
  it('returns no_block when content empty or no tag', () => {
    assert.equal(diagnoseAssistantTrace('').kind, 'no_block')
    assert.equal(diagnoseAssistantTrace('hello world').kind, 'no_block')
  })

  it('returns empty_block when tags have no inner text', () => {
    assert.equal(
      diagnoseAssistantTrace('x<ex-trace-keeper></ex-trace-keeper>').kind,
      'empty_block',
    )
  })

  it('returns json_parse_failed for unrepairable invalid json', () => {
    const d = diagnoseAssistantTrace(
      'reply<ex-trace-keeper>{not json}</ex-trace-keeper>',
    )
    assert.equal(d.kind, 'json_parse_failed')
    if (d.kind === 'json_parse_failed') {
      assert.ok(d.detail && d.detail.length > 0)
    }
  })

  it('returns valid_json when repairable trailing comma', () => {
    assert.equal(
      diagnoseAssistantTrace(
        'a<ex-trace-keeper>{"scene":{"location":"x"},}</ex-trace-keeper>',
      ).kind,
      'valid_json',
    )
  })

  it('returns json_parse_failed for trailing comma when repair disabled', () => {
    assert.equal(
      diagnoseAssistantTrace(
        'a<ex-trace-keeper>{"scene":{"location":"x"},}</ex-trace-keeper>',
        { repair: false },
      ).kind,
      'json_parse_failed',
    )
  })

  it('returns valid_json when parse succeeds', () => {
    assert.equal(
      diagnoseAssistantTrace(
        'a<ex-trace-keeper>{"scene":{"location":"x"}}</ex-trace-keeper>',
      ).kind,
      'valid_json',
    )
  })

  it('json_parse_failed when any non-empty block stays invalid', () => {
    assert.equal(
      diagnoseAssistantTrace(
        '<ex-trace-keeper>{bad}</ex-trace-keeper><ex-trace-keeper>{"ok":1}</ex-trace-keeper>',
      ).kind,
      'json_parse_failed',
    )
  })
})

describe('extractTraceKeeperState', () => {
  it('parses last valid block', () => {
    assert.deepEqual(
      extractTraceKeeperState('hello<ex-trace-keeper>{"x":1}</ex-trace-keeper>'),
      { x: 1 },
    )
  })

  it('repairs last repairable block', () => {
    assert.deepEqual(
      extractTraceKeeperState(
        'hello<ex-trace-keeper>{"x":1,}</ex-trace-keeper>',
      ),
      { x: 1 },
    )
  })
})

describe('upsertTraceKeeperBlockInAssistant', () => {
  it('appends block after narrative', () => {
    const out = upsertTraceKeeperBlockInAssistant('hello world', { x: 1 })
    assert.equal(out, 'hello world\n\n<ex-trace-keeper>{"x":1}</ex-trace-keeper>')
  })

  it('replaces existing block', () => {
    const out = upsertTraceKeeperBlockInAssistant(
      'story<ex-trace-keeper>{"old":1}</ex-trace-keeper>',
      { new: 2 },
    )
    assert.equal(out, 'story\n\n<ex-trace-keeper>{"new":2}</ex-trace-keeper>')
  })

  it('writes block only when narrative empty', () => {
    assert.equal(
      upsertTraceKeeperBlockInAssistant('<ex-trace-keeper>{"a":1}</ex-trace-keeper>', {
        b: 2,
      }),
      '<ex-trace-keeper>{"b":2}</ex-trace-keeper>',
    )
  })
})

describe('inspectAssistantTraceJson / rewriteAssistantTraceBlocks', () => {
  it('ok when no block or strict json', () => {
    assert.deepEqual(inspectAssistantTraceJson('hello', true), { status: 'ok' })
    assert.deepEqual(
      inspectAssistantTraceJson(
        'a<ex-trace-keeper>{"x":1}</ex-trace-keeper>',
        true,
      ),
      { status: 'ok' },
    )
  })

  it('invalid trailing comma is repairable when repair on', () => {
    const raw = 'a<ex-trace-keeper>{"x":1,}</ex-trace-keeper>'
    const inspected = inspectAssistantTraceJson(raw, true)
    assert.equal(inspected.status, 'invalid')
    if (inspected.status === 'invalid') {
      assert.equal(inspected.repairable, true)
      assert.equal(
        inspected.repairedContent,
        'a<ex-trace-keeper>{"x":1}</ex-trace-keeper>',
      )
    }
  })

  it('invalid trailing comma is not repairable when repair off', () => {
    const inspected = inspectAssistantTraceJson(
      'a<ex-trace-keeper>{"x":1,}</ex-trace-keeper>',
      false,
    )
    assert.deepEqual(inspected, { status: 'invalid', repairable: false })
  })

  it('rewriteAssistantTraceBlocks repairs and canonicalizes', () => {
    const out = rewriteAssistantTraceBlocks(
      'n<ex-trace-keeper>{"x":1,}</ex-trace-keeper>',
      true,
    )
    assert.deepEqual(out.state, { x: 1 })
    assert.equal(out.content, 'n<ex-trace-keeper>{"x":1}</ex-trace-keeper>')
  })

  it('rewriteAssistantTraceBlocks does not silently accept invented nulls', () => {
    const raw = 'n<ex-trace-keeper>{"hp": 10, "max": }</ex-trace-keeper>'
    const out = rewriteAssistantTraceBlocks(raw, true)
    assert.equal(out.state, null)
    assert.equal(out.content, raw)
  })

  it('rewriteAssistantTraceBlocks clears state when any block stays invalid', () => {
    const raw =
      'a<ex-trace-keeper>{"x":1}</ex-trace-keeper>b<ex-trace-keeper>{bad}</ex-trace-keeper>'
    const out = rewriteAssistantTraceBlocks(raw, false)
    assert.equal(out.state, null)
    assert.equal(out.content, raw)
  })
})
