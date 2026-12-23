import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const SERVER_TEST_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_SRC = path.join(SERVER_TEST_DIR, '..', 'src')
const REPO_ROOT = path.resolve(SERVER_TEST_DIR, '..', '..')
const INTEGRATION_SCRIPT = path.join(
  SERVER_SRC,
  'integration',
  'memory-rebuild-write-integration.ts',
)

describe('conversation memory rebuild side-table write', () => {
  it('keeps the old table until commit, and discard restores availability', async (t) => {
    const dataDir = path.join(REPO_ROOT, '.tmp', 'memory-rebuild-write')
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
    assert.match(result.stdout, /\[memory-rebuild-write-integration\] ok/)
  })
})
