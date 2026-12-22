import path from 'node:path'
import { readConfigFile, REPO_ROOT } from './load-config.mjs'

export { REPO_ROOT }

/** 避开 Windows 常见保留段 3326–3425（Hyper-V 等） */
export const DEFAULT_SERVER_PORT = 3450
export const DEFAULT_WEB_PORT = 3451

function parsePort(value, label) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`invalid ${label}: ${value} (must be an integer from 1 to 65535)`)
  }
  return n
}

function parseNonNegativeInt(value, label, fallback) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0) {
    if (value == null || value === '') return fallback
    throw new Error(`invalid ${label}: ${value} (must be an integer ≥ 0)`)
  }
  return n
}

/**
 * 应用配置：环境变量 > config.yaml > 默认值
 * - 端口：PORT/SERVER_PORT、WEB_PORT
 * - 启动：startCountdownSeconds（START_COUNTDOWN_SEC 可覆盖）
 */
export function loadDevConfig() {
  const cfg = readConfigFile()

  const serverFromEnv = process.env.PORT?.trim() || process.env.SERVER_PORT?.trim()
  const webFromEnv = process.env.WEB_PORT?.trim()
  const countdownFromEnv = process.env.START_COUNTDOWN_SEC?.trim()

  const serverPort = serverFromEnv
    ? parsePort(serverFromEnv, 'PORT/SERVER_PORT')
    : cfg.serverPort != null
      ? parsePort(cfg.serverPort, 'config.yaml serverPort')
      : DEFAULT_SERVER_PORT

  const webPort = webFromEnv
    ? parsePort(webFromEnv, 'WEB_PORT')
    : cfg.webPort != null
      ? parsePort(cfg.webPort, 'config.yaml webPort')
      : DEFAULT_WEB_PORT

  const startCountdownSeconds = countdownFromEnv
    ? parseNonNegativeInt(
        countdownFromEnv,
        'START_COUNTDOWN_SEC',
        5,
      )
    : cfg.startCountdownSeconds != null
      ? parseNonNegativeInt(
          cfg.startCountdownSeconds,
          'config.yaml startCountdownSeconds',
          5,
        )
      : 5

  return { serverPort, webPort, startCountdownSeconds, repoRoot: REPO_ROOT }
}

/** 监听地址：环境变量 HOST > config.yaml host > 0.0.0.0（与 server resolveListenHost 一致） */
export function resolveListenHost() {
  const fromEnv = process.env.HOST?.trim()
  if (fromEnv) return fromEnv
  const cfg = readConfigFile()
  const fromCfg = typeof cfg.host === 'string' ? cfg.host.trim() : ''
  if (fromCfg) return fromCfg
  return '0.0.0.0'
}

function stripHostBrackets(host) {
  const h = String(host ?? '').trim()
  if (h.startsWith('[') && h.endsWith(']')) return h.slice(1, -1)
  return h
}

function isWildcardListenHost(host) {
  const h = stripHostBrackets(host)
  return h === '0.0.0.0' || h === '::'
}

/** 探测用 host：通配监听回退到对应回环地址 */
export function probeHostForListen(listenHost) {
  const h = stripHostBrackets(listenHost)
  if (h === '::') return '::1'
  if (h === '0.0.0.0' || !h) return '127.0.0.1'
  return h
}

/** 启动后打印的 URL，与真实监听 host 对齐；通配地址用回环 */
export function publicUrlForListen(listenHost, port) {
  const probe = probeHostForListen(listenHost)
  const display = isWildcardListenHost(listenHost)
    ? probe === '::1'
      ? '[::1]'
      : '127.0.0.1'
    : probe.includes(':')
      ? `[${probe}]`
      : probe
  return `http://${display}:${port}/`
}

/** 数据目录：环境变量 DATA_DIR > config.yaml dataDir > 仓库 data/ */
export function resolveDataDir() {
  const fromEnv = process.env.DATA_DIR?.trim()
  if (fromEnv) {
    return path.isAbsolute(fromEnv)
      ? fromEnv
      : path.resolve(process.cwd(), fromEnv)
  }
  const cfg = readConfigFile()
  const fromCfg = typeof cfg.dataDir === 'string' ? cfg.dataDir.trim() : ''
  if (fromCfg) {
    return path.isAbsolute(fromCfg)
      ? fromCfg
      : path.resolve(REPO_ROOT, fromCfg)
  }
  return path.join(REPO_ROOT, 'data')
}
