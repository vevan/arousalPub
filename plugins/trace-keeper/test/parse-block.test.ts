import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  diagnoseAssistantTrace,
  extractTraceKeeperState,
  normalizePatchState,
  parseLlmTraceKeeperJson,
  parseTraceKeeperJson,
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

  it('rejects arrays and non-objects', () => {
    assert.equal(parseLlmTraceKeeperJson('[1]'), null)
    assert.equal(parseLlmTraceKeeperJson('"x"'), null)
  })

  it('rejects repaired output over MAX_STATE_BYTES', () => {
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

  it('valid_json when later block is valid even if earlier invalid', () => {
    assert.equal(
      diagnoseAssistantTrace(
        '<ex-trace-keeper>{bad}</ex-trace-keeper><ex-trace-keeper>{"ok":1}</ex-trace-keeper>',
      ).kind,
      'valid_json',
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
