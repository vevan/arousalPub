import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import { buildTurnMemoryOptimizeOptions } from '../src/memory-store.js'

const SERVER_TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_SRC = path.join(SERVER_TEST_DIR, '..', 'src')
const REPO_ROOT = path.resolve(SERVER_TEST_DIR, '..', '..')
const INTEGRATION_SCRIPT = path.join(
  SERVER_SRC,
  'integration',
  'memory-seal-optimize-integration.ts',
)

describe('buildTurnMemoryOptimizeOptions', () => {
  it('keeps aggressive cleanup and sets targetRowsPerFragment', () => {
    const opts = buildTurnMemoryOptimizeOptions({
      aggressiveCleanup: true,
      targetRowsPerFragment: 100,
    })
    assert.ok(opts?.cleanupOlderThan instanceof Date)
    assert.deepEqual(opts?.compactionOptions, { targetRowsPerFragment: 100 })
  })

  it('omits compaction when target is missing or invalid', () => {
    const cleanupOnly = buildTurnMemoryOptimizeOptions({
      aggressiveCleanup: true,
    })
    assert.ok(cleanupOnly?.cleanupOlderThan instanceof Date)
    assert.equal(cleanupOnly?.compactionOptions, undefined)

    assert.equal(
      buildTurnMemoryOptimizeOptions({ targetRowsPerFragment: 0 }),
      undefined,
    )
    assert.equal(buildTurnMemoryOptimizeOptions(), undefined)
  })
})

describe('conversation chunk seal local optimize', () => {
  it('calls local optimize with the sealed chunk turnsPerFile', async (t) => {
    const dataDir = path.join(REPO_ROOT, '.tmp', 'memory-seal-optimize')
    await rm(dataDir, { recursive: true, force: true })
    await mkdir(dataDir, { recursive: true })
    t.after(async () => {
      await rm(dataDir, { recursive: true, force: true })
    })

    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', INTEGRATION_SCRIPT],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          DATA_DIR: dataDir,
          AROUSAL_TEST_USER_ID: 'a1b2c3d4',
        },
        encoding: 'utf8',
        timeout: 120_000,
      },
    )

    if (result.status !== 0) {
      assert.fail(
        `integration exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
      )
    }
    assert.match(result.stdout, /\[memory-seal-optimize-integration\] ok/)
  })
})
