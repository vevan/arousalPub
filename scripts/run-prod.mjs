import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createConnection } from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { ensureDependencies } from './ensure-deps.mjs'
import { spawnSyncNpm } from './spawn-npm.mjs'

/** Must run before any import that needs root `yaml` (fresh clone has no node_modules). */
const repoRootEarly = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
ensureDependencies(repoRootEarly, { label: 'start' })

const {
  buildMetaPath,
  getGitHeadCommit,
  isBuildStaleForGit,
  readBuildMeta,
} = await import('./build-meta.mjs')
const { loadDevConfig, resolveListenHost, probeHostForListen, publicUrlForListen } =
  await import('./dev-config.mjs')
const { ensurePluginDist } = await import('./plugin-dist.mjs')
const { runBuildCountdownPrompt } = await import('./prompt-build-countdown.mjs')
const { printTerminalLink } = await import('./terminal-link.mjs')

const { serverPort, repoRoot, startCountdownSeconds } = loadDevConfig()
const listenHost = resolveListenHost()
const probeHost = probeHostForListen(listenHost)

const webIndex = path.join(repoRoot, 'web', 'dist', 'index.html')
const serverEntry = path.join(repoRoot, 'server', 'dist', 'index.js')

function runBuild() {
  console.log('[start] Building web + server …\n')
  const r = spawnSyncNpm(['run', 'build'], {
    cwd: repoRoot,
    stdio: 'inherit',
  })
  if (r.status !== 0) {
    process.exit(r.status ?? 1)
  }
}

function logGitStaleReason() {
  const current = getGitHeadCommit(repoRoot)
  const meta = readBuildMeta(buildMetaPath(repoRoot))
  const built = meta?.gitCommit?.slice(0, 7) ?? '(none)'
  const now = current?.slice(0, 7) ?? '?'
  console.log(
    `[start] Git commit changed (${built} → ${now}), rebuilding …`,
  )
}

const missingDist =
  !existsSync(webIndex) || !existsSync(serverEntry)
const gitStale = isBuildStaleForGit({ repoRoot })

if (missingDist || gitStale) {
  if (missingDist) {
    console.log('[start] Build output not found, building …')
  } else {
    logGitStaleReason()
  }
  runBuild()
} else {
  const rebuild = await runBuildCountdownPrompt({
    seconds: startCountdownSeconds,
  })
  if (rebuild) {
    runBuild()
  }
}

if (!existsSync(serverEntry)) {
  console.error('[start] Build failed: missing server/dist/index.js')
  process.exit(1)
}
if (!existsSync(webIndex)) {
  console.error('[start] Build failed: missing web/dist/index.html')
  process.exit(1)
}

/** 宿主未重建时也须保证插件 dist（已不入库；缺则本地编） */
await ensurePluginDist()

function probePort(port, host = probeHost) {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host })
    let settled = false
    const finish = (open) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(1_000, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

async function assertPortFree(port, host = probeHost) {
  if (await probePort(port, host)) {
    throw new Error(
      `Port ${port} is already in use. Stop the existing process before starting again.`,
    )
  }
}

async function waitForPort(port, { host = probeHost, timeoutMs = 90_000 } = {}) {
  const start = Date.now()
  while (Date.now() - start <= timeoutMs) {
    if (await probePort(port, host)) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(
    `Server not listening on ${host}:${port} within ${timeoutMs / 1000}s. Check whether the port is in use or the server failed to start.`,
  )
}

try {
  await assertPortFree(serverPort)
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
}

const child = spawn('node', ['dist/index.js'], {
  cwd: path.join(repoRoot, 'server'),
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'production',
    SERVE_STATIC: '1',
    PORT: String(serverPort),
  },
})

process.on('SIGINT', () => child.kill('SIGTERM'))
process.on('SIGTERM', () => child.kill('SIGTERM'))

try {
  await Promise.race([
    waitForPort(serverPort),
    new Promise((_, reject) => {
      child.once('exit', (code, signal) => {
        reject(
          new Error(
            signal
              ? `Server exited before listen (${signal})`
              : `Server exited before listen (code ${code ?? 1})`,
          ),
        )
      })
    }),
  ])
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  if (child.exitCode == null && child.signalCode == null) {
    child.kill('SIGTERM')
  }
  process.exit(1)
}

if (child.exitCode != null || child.signalCode != null) {
  console.error('[start] Server exited before becoming ready')
  process.exit(child.exitCode ?? 1)
}

const url = publicUrlForListen(listenHost, serverPort)
console.log(
  '[start] Open in browser (keep this window running; port in config.yaml serverPort)',
)
printTerminalLink(url)
console.log('')

child.on('exit', (code, signal) => {
  if (signal) process.exit(1)
  process.exit(code ?? 0)
})
