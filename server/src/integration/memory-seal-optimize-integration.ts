/**
 * 对话分片封存后本地 turn_memory optimize — 独立进程 + DATA_DIR。
 */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as lancedb from '@lancedb/lancedb'
import { getUserDataDir } from '../config.js'
import { conversationDir } from '../chat-storage-io.js'
import { sealChunkMemorySegment } from '../memory-index.js'
import {
  optimizeTurnMemoryTable,
  upsertTurnMemoryRowsBatch,
  type TurnMemoryRow,
} from '../memory-store.js'
import { HYBRID_FTS_SETTINGS_DEFAULTS } from '../hybrid-fts-settings.js'
import { runRequestUserAsync } from '../user-context.js'

const USER_ID = process.env.AROUSAL_TEST_USER_ID?.trim() || 'a1b2c3d4'
const CONVERSATION_ID = 'c0ffee01'
const CHUNK_FILE = 'turn-000000-000009.json'
const TURNS_PER_FILE = 10

function row(i: number): TurnMemoryRow {
  return {
    turnId: `t${String(i).padStart(7, '0')}`,
    turnOrdinal: i,
    branchPath: '',
    chunkFileName: CHUNK_FILE,
    corpus: `turn ${i}`,
    vector: [1, 0, 0, 0],
  }
}

async function openTurnMemoryTable() {
  const uri = path.join(
    getUserDataDir(USER_ID),
    'memory',
    'conversations',
    CONVERSATION_ID,
  )
  const db = await lancedb.connect(uri)
  return db.openTable('turn_memory')
}

await runRequestUserAsync(USER_ID, async () => {
  const convDir = conversationDir(CONVERSATION_ID)
  await mkdir(convDir, { recursive: true })
  await writeFile(
    path.join(convDir, 'index.json'),
    JSON.stringify({ id: CONVERSATION_ID, title: 'optimize' }),
  )
  await writeFile(
    path.join(convDir, CHUNK_FILE),
    JSON.stringify({
      schemaVersion: 1,
      meta: {
        chunkId: 'turn-000000-000009',
        ordinalRange: { start: 0, end: 9 },
        turnsPerFile: TURNS_PER_FILE,
        links: { previous: null, next: null, branches: [] },
      },
      turns: [],
    }),
  )

  const rowCount = 25
  for (let i = 0; i < rowCount; i++) {
    await upsertTurnMemoryRowsBatch(
      CONVERSATION_ID,
      [row(i)],
      HYBRID_FTS_SETTINGS_DEFAULTS,
    )
  }

  const table = await openTurnMemoryTable()
  const before = await table.stats()
  assert.ok(
    before.fragmentStats.numFragments >= rowCount,
    `expected many fragments before optimize, got ${before.fragmentStats.numFragments}`,
  )
  const fts = (await table.listIndices()).find((idx) => idx.indexType === 'FTS')
  assert.equal(fts?.indexDetails?.with_position, false)

  await assert.rejects(
    () => table.compactAsync({ targetRowsPerFragment: TURNS_PER_FILE }),
    /only supported on remote tables/,
  )

  await sealChunkMemorySegment(CONVERSATION_ID, CHUNK_FILE, '')
  const afterTable = await openTurnMemoryTable()
  const afterSeal = await afterTable.stats()
  assert.ok(
    afterSeal.fragmentStats.numFragments < before.fragmentStats.numFragments,
    `seal optimize should merge fragments: ${before.fragmentStats.numFragments} -> ${afterSeal.fragmentStats.numFragments}`,
  )
  // 0.42.1 的 target 不是精确输出行数；25 行、目标 10 时最大 fragment 应明显小于整表 25 行。
  assert.ok(
    afterSeal.fragmentStats.lengths.max < rowCount,
    `targetRowsPerFragment=${TURNS_PER_FILE} should keep max fragment below full table, got ${afterSeal.fragmentStats.lengths.max}`,
  )
  assert.ok(
    afterSeal.fragmentStats.lengths.max <= 15,
    `expected compaction near chunk turnsPerFile, max fragment ${afterSeal.fragmentStats.lengths.max}`,
  )

  await optimizeTurnMemoryTable(CONVERSATION_ID, HYBRID_FTS_SETTINGS_DEFAULTS, {
    aggressiveCleanup: true,
    targetRowsPerFragment: TURNS_PER_FILE,
  })
  const afterAgain = await (await openTurnMemoryTable()).stats()
  assert.equal(
    afterAgain.fragmentStats.numFragments,
    afterSeal.fragmentStats.numFragments,
  )
})

console.log('[memory-seal-optimize-integration] ok')
