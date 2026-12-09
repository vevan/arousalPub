import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
// 与 tools-mode 一样走 dist（src → bundle-resolve → .hbs，tsx 无法直接加载）
import { withLiveStateLock } from '../dist/server.mjs'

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
