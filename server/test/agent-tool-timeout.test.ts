import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { raceWithToolTimeout } from '../src/agent/agent-limits.js'

describe('raceWithToolTimeout', () => {
  it('awaits late work after timeout so callers see settled side effects', async () => {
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
})
