import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { accumulateAssistantTurnFromSse } from '../src/agent/accumulate-assistant-from-sse.js'
import { parseSseDataLine } from '../src/sse-assistant.js'

describe('parseSseDataLine tool_calls', () => {
  it('exposes toolCallsDelta and finishReason', () => {
    const d = parseSseDataLine(
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"fixture_echo","arguments":""}}]},"finish_reason":null}]}',
    )
    assert.ok(d?.toolCallsDelta)
    const done = parseSseDataLine(
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}',
    )
    assert.equal(done?.finishReason, 'tool_calls')
  })

  it('exposes prompt and completion tokens from usage-only chunk', () => {
    const d = parseSseDataLine(
      'data: {"choices":[],"usage":{"prompt_tokens":54798,"completion_tokens":3188,"total_tokens":57986}}',
    )
    assert.equal(d?.promptTokens, 54798)
    assert.equal(d?.completionTokens, 3188)
  })
})

describe('ToolCallAccumulator missing index', () => {
  it('drops deltas without a finite index', async () => {
    const { ToolCallAccumulator } = await import(
      '../src/agent/tool-call-accumulator.js'
    )
    const acc = new ToolCallAccumulator()
    acc.applyDeltaToolCalls([
      {
        id: 'c0',
        function: { name: 'a', arguments: '{}' },
      },
      {
        index: 0,
        id: 'c1',
        function: { name: 'fixture_echo', arguments: '{"x":1}' },
      },
    ])
    const calls = acc.toToolCalls()
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.function.name, 'fixture_echo')
  })

  it('accepts numeric string indexes', async () => {
    const { ToolCallAccumulator } = await import(
      '../src/agent/tool-call-accumulator.js'
    )
    const acc = new ToolCallAccumulator()
    acc.applyDeltaToolCalls([
      {
        index: '1',
        id: 'c2',
        function: { name: 'fixture_echo', arguments: '{}' },
      },
    ])
    const calls = acc.toToolCalls()
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.id, 'c2')
  })
})

describe('accumulateAssistantTurnFromSse', () => {
  it('builds tool_calls from chunked SSE', async () => {
    const lines = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"fixture_echo","arguments":""}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"text\\":\\"x\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder()
        for (const line of lines) controller.enqueue(enc.encode(line))
        controller.close()
      },
    })
    const turn = await accumulateAssistantTurnFromSse(stream)
    assert.equal(turn.finishReason, 'tool_calls')
    assert.equal(turn.toolCalls.length, 1)
    assert.equal(turn.toolCalls[0]?.function.name, 'fixture_echo')
    assert.equal(turn.toolCalls[0]?.function.arguments, '{"text":"x"}')
  })

  it('keeps prompt and completion tokens from the usage chunk', async () => {
    const lines = [
      'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":8}}\n\n',
      'data: [DONE]\n\n',
    ]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder()
        for (const line of lines) controller.enqueue(enc.encode(line))
        controller.close()
      },
    })
    const turn = await accumulateAssistantTurnFromSse(stream)
    assert.equal(turn.content, 'hello')
    assert.equal(turn.promptTokens, 120)
    assert.equal(turn.completionTokens, 8)
  })
})
