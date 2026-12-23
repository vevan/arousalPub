/**
 * 远期记忆重建旁路写入 — 独立进程 + DATA_DIR。
 */
import assert from 'node:assert/strict'
import { access, rename } from 'node:fs/promises'
import path from 'node:path'
import * as lancedb from '@lancedb/lancedb'
import { getUserDataDir } from '../config.js'
import { closeLanceDb } from '../lance-connection-pool.js'
import {
  commitTurnMemoryRebuild,
  discardTurnMemoryRebuild,
  replaceTurnMemoryIndex,
  searchTurnMemoryVectors,
  writeTurnMemoryRebuildWindow,
  type TurnMemoryRow,
} from '../memory-store.js'
import { HYBRID_FTS_SETTINGS_DEFAULTS } from '../hybrid-fts-settings.js'
import { runRequestUserAsync } from '../user-context.js'

const USER_ID = process.env.AROUSAL_TEST_USER_ID?.trim() || 'a1b2c3d4'
const CONVERSATION_ID = 'c0ffee02'

function row(id: string, ordinal: number, corpus: string): TurnMemoryRow {
  return {
    turnId: id,
    turnOrdinal: ordinal,
    branchPath: '',
    chunkFileName: 'turn-000000-000009.json',
    corpus,
    vector: [1, 0, 0, 0],
  }
}

function liveUri(): string {
  return path.join(
    getUserDataDir(USER_ID),
    'memory',
    'conversations',
    CONVERSATION_ID,
  )
}

async function exists(target: string): Promise<boolean> {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

async function liveTurnIds(): Promise<string[]> {
  const db = await lancedb.connect(liveUri())
  const table = await db.openTable('turn_memory')
  const raw = (await table.query().select(['turnId']).toArray()) as {
    turnId?: unknown
  }[]
  db.close()
  return raw.map((r) => String(r.turnId ?? '')).filter(Boolean).sort()
}

await runRequestUserAsync(USER_ID, async () => {
  await replaceTurnMemoryIndex(
    CONVERSATION_ID,
    [row('t_old', 0, 'old row')],
    HYBRID_FTS_SETTINGS_DEFAULTS,
  )
  assert.deepEqual(await liveTurnIds(), ['t_old'])

  await writeTurnMemoryRebuildWindow(
    CONVERSATION_ID,
    [row('t_new1', 1, 'new window 1')],
    HYBRID_FTS_SETTINGS_DEFAULTS,
  )
  assert.equal(await exists(`${liveUri()}.rebuild`), true)
  assert.deepEqual(await liveTurnIds(), ['t_old'])

  await writeTurnMemoryRebuildWindow(
    CONVERSATION_ID,
    [row('t_new2', 2, 'new window 2')],
    HYBRID_FTS_SETTINGS_DEFAULTS,
  )
  assert.deepEqual(await liveTurnIds(), ['t_old'])

  await discardTurnMemoryRebuild(CONVERSATION_ID)
  assert.equal(await exists(`${liveUri()}.rebuild`), false)
  assert.deepEqual(await liveTurnIds(), ['t_old'])

  await writeTurnMemoryRebuildWindow(
    CONVERSATION_ID,
    [row('t_new1', 1, 'new window 1'), row('t_new2', 2, 'new window 2')],
    HYBRID_FTS_SETTINGS_DEFAULTS,
  )
  await writeTurnMemoryRebuildWindow(
    CONVERSATION_ID,
    [row('t_new3', 3, 'new window 3')],
    HYBRID_FTS_SETTINGS_DEFAULTS,
  )
  await commitTurnMemoryRebuild(CONVERSATION_ID)
  assert.equal(await exists(`${liveUri()}.rebuild`), false)
  assert.deepEqual(await liveTurnIds(), ['t_new1', 't_new2', 't_new3'])

  closeLanceDb(liveUri())
  await rename(liveUri(), `${liveUri()}.__retired`)
  assert.equal(await exists(liveUri()), false)
  const recoveredHits = await searchTurnMemoryVectors(
    CONVERSATION_ID,
    [1, 0, 0, 0],
    'new window',
    HYBRID_FTS_SETTINGS_DEFAULTS,
    10,
  )
  assert.ok(recoveredHits.some((hit) => hit.turnId === 't_new1'))
  assert.equal(await exists(liveUri()), true)
  assert.deepEqual(await liveTurnIds(), ['t_new1', 't_new2', 't_new3'])

  await writeTurnMemoryRebuildWindow(
    CONVERSATION_ID,
    [row('t_swap', 4, 'swap window')],
    HYBRID_FTS_SETTINGS_DEFAULTS,
  )
  closeLanceDb(liveUri())
  closeLanceDb(`${liveUri()}.rebuild`)
  await rename(liveUri(), `${liveUri()}.__retired`)
  await commitTurnMemoryRebuild(CONVERSATION_ID)
  assert.equal(await exists(`${liveUri()}.__retired`), false)
  assert.deepEqual(await liveTurnIds(), ['t_swap'])
})

console.log('[memory-rebuild-write-integration] ok')
