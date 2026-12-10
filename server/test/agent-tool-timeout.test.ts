import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  AGENT_TOOL_SETTLE_TIMEOUT_MS,
  raceWithToolTimeout,
} from '../src/agent/agent-limits.js'

describe('raceWithToolTimeout', () => {
  it('awaits late work after timeout within settle budget', async () => {
    let workFinished = false
    const started = Date.now()
    await assert.rejects(
      () =>
        raceWithToolTimeout(
          async (signal) => {
            await new Promise((r) => setTimeout(r, 80))
            assert.equal(signal.aborted, true)
            workFinished = true
            return 'late'
          },
          undefined,
          15,
          200,
        ),
      (err: unknown) => {
        assert.ok(err && typeof err === 'object' && 'code' in err)
        assert.equal((err as { code?: string }).code, 'tool_timeout')
        return true
      },
    )
    assert.equal(workFinished, true)
    assert.ok(Date.now() - started >= 80)
  })

  it('does not wait forever when settle budget elapses', async () => {
    let workFinished = false
    const started = Date.now()
    await assert.rejects(
      () =>
        raceWithToolTimeout(
          async () => {
            await new Promise((r) => setTimeout(r, 400))
            workFinished = true
            return 'late'
          },
          undefined,
          20,
          40,
        ),
      (err: unknown) => {
        assert.ok(err && typeof err === 'object' && 'code' in err)
        assert.equal((err as { code?: string }).code, 'tool_timeout')
        return true
      },
    )
    const elapsed = Date.now() - started
    // 超时 + 收尾上限附近返回，不等到 400ms work
    assert.ok(elapsed < 200, `elapsed=${elapsed}`)
    assert.equal(workFinished, false)
    assert.ok(AGENT_TOOL_SETTLE_TIMEOUT_MS >= 1000)
  })

  it('rethrows cancelled after bounded settle', async () => {
    const parent = new AbortController()
    setTimeout(() => parent.abort(), 15)
    await assert.rejects(
      () =>
        raceWithToolTimeout(
          async () => {
            await new Promise((r) => setTimeout(r, 80))
            return 'x'
          },
          parent.signal,
          5_000,
          30,
        ),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, 'cancelled')
        return true
      },
    )
  })
})
