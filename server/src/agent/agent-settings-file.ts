/**
 * data/{userId}/agent-settings.json 读写（G1 瘦身：仅 agentMode）。
 * 图见 agent-graph-file.ts；旧盘 steps/edges 等字段忽略、不双写。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { getUserDataDir } from '../config.js'
import { getCurrentUserId } from '../user-context.js'
import { normalizeAgentMode } from './agent-mode.js'
import { AgentSettingsValidationError } from './agent-settings-error.js'
import {
  AGENT_SETTINGS_SCHEMA_VERSION,
  emptyAgentSettingsDocument,
  type AgentSettingsDocument,
} from './agent-settings-types.js'

export { AgentSettingsValidationError } from './agent-settings-error.js'

export function getAgentSettingsPath(userId?: string): string {
  const uid = userId ?? (() => {
    try {
      return getCurrentUserId()
    } catch {
      return ''
    }
  })()
  if (!uid) {
    throw new AgentSettingsValidationError('user_context_required')
  }
  return path.join(getUserDataDir(uid), 'agent-settings.json')
}

export function parseAgentSettingsDocument(
  raw: unknown,
): AgentSettingsDocument {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError('document_invalid')
  }
  const o = raw as Record<string, unknown>
  if (o.schemaVersion !== AGENT_SETTINGS_SCHEMA_VERSION) {
    throw new AgentSettingsValidationError('schema_version_invalid')
  }
  const doc: AgentSettingsDocument = {
    schemaVersion: AGENT_SETTINGS_SCHEMA_VERSION,
    agentMode: normalizeAgentMode(o.agentMode),
  }
  if (typeof o.updatedAt === 'string') doc.updatedAt = o.updatedAt
  return doc
}

export async function readAgentSettingsDocument(
  userId?: string,
): Promise<AgentSettingsDocument> {
  try {
    const p = getAgentSettingsPath(userId)
    if (!existsSync(p)) return emptyAgentSettingsDocument()
    const text = await readFile(p, 'utf8')
    const raw = JSON.parse(text) as unknown
    try {
      return parseAgentSettingsDocument(raw)
    } catch (e) {
      // 坏文档：仅尝试保留 mode
      if (e instanceof AgentSettingsValidationError && raw && typeof raw === 'object') {
        const o = raw as Record<string, unknown>
        return {
          schemaVersion: AGENT_SETTINGS_SCHEMA_VERSION,
          agentMode: normalizeAgentMode(o.agentMode),
          ...(typeof o.updatedAt === 'string' ? { updatedAt: o.updatedAt } : {}),
        }
      }
      throw e
    }
  } catch (e) {
    if (
      e instanceof AgentSettingsValidationError &&
      e.message === 'user_context_required'
    ) {
      return emptyAgentSettingsDocument()
    }
    if (e instanceof AgentSettingsValidationError) throw e
    throw new AgentSettingsValidationError('agent_settings_read_failed')
  }
}

export async function writeAgentSettingsDocument(
  doc: AgentSettingsDocument,
  userId?: string,
): Promise<AgentSettingsDocument> {
  const parsed = parseAgentSettingsDocument(doc)
  const next: AgentSettingsDocument = {
    schemaVersion: AGENT_SETTINGS_SCHEMA_VERSION,
    agentMode: parsed.agentMode,
    updatedAt: new Date().toISOString(),
  }
  const uid = userId ?? getCurrentUserId()
  const dir = getUserDataDir(uid)
  await mkdir(dir, { recursive: true })
  const target = getAgentSettingsPath(uid)
  const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 10)}.tmp`
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  const { rename } = await import('node:fs/promises')
  await rename(tmp, target)
  return next
}

/** 新建用户一次性 seed（空文档 + off）；不写 agent-graph.json */
export async function seedDefaultAgentSettingsForUser(
  userId: string,
): Promise<void> {
  const p = getAgentSettingsPath(userId)
  if (existsSync(p)) return
  await writeAgentSettingsDocument(emptyAgentSettingsDocument(), userId)
}
