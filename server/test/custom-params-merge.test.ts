import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { mergeCustomParamsIntoPayload } from '../src/custom-params-merge.js'

describe('mergeCustomParamsIntoPayload', () => {
  it('merges extensions but not core protected keys', () => {
    const payload: Record<string, unknown> = {
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    }
    mergeCustomParamsIntoPayload(payload, {
      stop: ['\n'],
      model: 'evil',
      messages: [],
      stream: false,
      tools: [],
    })
    assert.equal(payload.model, 'm')
    assert.deepEqual(payload.messages, [{ role: 'user', content: 'hi' }])
    assert.equal(payload.stream, true)
    assert.equal(payload.tools, undefined)
    assert.deepEqual(payload.stop, ['\n'])
  })

  it('allows overriding thinking and stream_options when merged last', () => {
    const payload: Record<string, unknown> = {
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      thinking: { type: 'enabled' },
    }
    mergeCustomParamsIntoPayload(payload, {
      thinking: {
        type: 'enabled',
        clear_thinking: 'true',
        reasoning_effort: 'high',
      },
      do_sample: 'true',
      stream_options: { include_usage: true, foo: 1 },
    })
    assert.deepEqual(payload.thinking, {
      type: 'enabled',
      clear_thinking: 'true',
      reasoning_effort: 'high',
    })
    assert.equal(payload.do_sample, 'true')
    assert.deepEqual(payload.stream_options, { include_usage: true, foo: 1 })
  })
})
