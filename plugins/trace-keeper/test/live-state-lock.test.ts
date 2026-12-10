import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
// 与 tools-mode 一样走 dist（src → bundle-resolve → .hbs，tsx 无法直接加载）
import {
  LIVE_STATE_FILE,
  withLiveStateLock,
  writeLiveStateUnlessAborted,
} from '../dist/server.mjs'

describe('withLiveStateLock', () => {
  it('serializes concurrent work on the same conversation', async () => {
    const order: number[] = []
    await Promise.all([
      withLiveStateLock('lockconv1', async () => {
        order.push(1)
        await new Promise((r) => setTimeout(r, 30))
        order.push(2)
      }),
      withLiveStateLock('lockconv1', async () => {
        order.push(3)
        order.push(4)
      }),
    ])
    assert.deepEqual(order, [1, 2, 3, 4])
  })

  it('allows different conversations in parallel', async () => {
    let aStarted = false
    let bStartedWhileAHeld = false
    await Promise.all([
      withLiveStateLock('lockconvA', async () => {
        aStarted = true
        await new Promise((r) => setTimeout(r, 40))
      }),
      (async () => {
        await new Promise((r) => setTimeout(r, 5))
        await withLiveStateLock('lockconvB', async () => {
          bStartedWhileAHeld = aStarted
        })
      })(),
    ])
    assert.equal(bStartedWhileAHeld, true)
  })
})

describe('writeLiveStateUnlessAborted', () => {
  function memApi(store: Map<string, string>) {
    return {
      pluginData: {
        async read(
          _scope: 'global' | 'conversation',
          relPath: string,
          conversationId?: string,
        ) {
          return store.get(`${conversationId}:${relPath}`) ?? null
        },
        async write(
          _scope: 'global' | 'conversation',
          relPath: string,
          content: string,
          conversationId?: string,
        ) {
          store.set(`${conversationId}:${relPath}`, content)
        },
        async delete(
          _scope: 'global' | 'conversation',
          relPath: string,
          conversationId?: string,
        ) {
          store.delete(`${conversationId}:${relPath}`)
        },
      },
    }
  }

  it('commits when signal stays open', async () => {
    const store = new Map<string, string>()
    const api = memApi(store)
    const ac = new AbortController()
    const r = await writeLiveStateUnlessAborted(
      api,
      'c1',
      { epoch: 1, state: { a: 1 }, agentRunId: 'run1' },
      ac.signal,
    )
    assert.equal(r.ok, true)
    if (!r.ok) return
    assert.equal(r.doc.state.a, 1)
    assert.ok(store.get(`c1:${LIVE_STATE_FILE}`))
  })

  it('rolls back when aborted after write', async () => {
    const store = new Map<string, string>()
    const api = memApi(store)
    store.set(
      `c1:${LIVE_STATE_FILE}`,
      JSON.stringify({
        epoch: 1,
        state: { keep: true },
        updatedAt: new Date().toISOString(),
        agentRunId: 'run1',
      }),
    )
    const ac = new AbortController()
    const origWrite = api.pluginData.write.bind(api.pluginData)
    api.pluginData.write = async (scope, relPath, content, conversationId) => {
      await origWrite(scope, relPath, content, conversationId)
      ac.abort()
    }
    const r = await writeLiveStateUnlessAborted(
      api,
      'c1',
      { epoch: 1, state: { poisoned: true }, agentRunId: 'run1' },
      ac.signal,
    )
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.code, 'cancelled')
    const raw = store.get(`c1:${LIVE_STATE_FILE}`)
    assert.ok(raw)
    const parsed = JSON.parse(raw!) as { state: { keep?: boolean; poisoned?: boolean } }
    assert.equal(parsed.state.keep, true)
    assert.equal(parsed.state.poisoned, undefined)
  })

  it('leaves file untouched when aborted before write', async () => {
    const store = new Map<string, string>()
    const api = memApi(store)
    store.set(
      `c1:${LIVE_STATE_FILE}`,
      JSON.stringify({
        epoch: 1,
        state: { keep: true },
        updatedAt: new Date().toISOString(),
      }),
    )
    const ac = new AbortController()
    ac.abort()
    const r = await writeLiveStateUnlessAborted(
      api,
      'c1',
      { epoch: 1, state: { poisoned: true } },
      ac.signal,
    )
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.code, 'cancelled')
    const parsed = JSON.parse(store.get(`c1:${LIVE_STATE_FILE}`)!) as {
      state: { keep?: boolean; poisoned?: boolean }
    }
    assert.equal(parsed.state.keep, true)
    assert.equal(parsed.state.poisoned, undefined)
  })

  it('deletes when aborted after write and no prior doc', async () => {
    const store = new Map<string, string>()
    const api = memApi(store)
    const ac = new AbortController()
    const origWrite = api.pluginData.write.bind(api.pluginData)
    api.pluginData.write = async (scope, relPath, content, conversationId) => {
      await origWrite(scope, relPath, content, conversationId)
      ac.abort()
    }
    const r = await writeLiveStateUnlessAborted(
      api,
      'c1',
      { epoch: 1, state: { a: 1 } },
      ac.signal,
    )
    assert.equal(r.ok, false)
    assert.equal(store.has(`c1:${LIVE_STATE_FILE}`), false)
  })

  it('returns rollback_failed when rollback write throws', async () => {
    const store = new Map<string, string>()
    const api = memApi(store)
    store.set(
      `c1:${LIVE_STATE_FILE}`,
      JSON.stringify({
        epoch: 1,
        state: { keep: true },
        updatedAt: new Date().toISOString(),
      }),
    )
    const ac = new AbortController()
    let writes = 0
    const origWrite = api.pluginData.write.bind(api.pluginData)
    api.pluginData.write = async (scope, relPath, content, conversationId) => {
      writes += 1
      if (writes === 1) {
        await origWrite(scope, relPath, content, conversationId)
        ac.abort()
        return
      }
      throw new Error('disk_full')
    }
    const r = await writeLiveStateUnlessAborted(
      api,
      'c1',
      { epoch: 1, state: { poisoned: true } },
      ac.signal,
    )
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.code, 'rollback_failed')
    assert.match(r.detail ?? '', /disk_full/)
  })
})
