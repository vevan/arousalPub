/**
 * 生效 Agent 模式 / 图：会话覆盖 ∪ 全局文档（DOC/53 §16.9 / §17.12）。
 */

import type { AgentMode } from './agent-mode.js'
import { normalizeAgentMode } from './agent-mode.js'
import { readAgentSettingsDocument } from './agent-settings-file.js'
import { readAgentGraphDocument } from './agent-graph-file.js'
import type {
  AgentFlowEdgeConfig,
  AgentGraphDocument,
  AgentPipelineStepConfig,
} from './agent-settings-types.js'
import { AGENT_GRAPH_SCHEMA_VERSION } from './agent-settings-types.js'
import type { AgentPipelinePolicy } from './agent-pipeline-policy.js'
import { compileAgentPipelinePolicyFromSteps } from './agent-settings-compile.js'
import type { CompileToolMeta } from './agent-settings-compile.js'
import { seedMinimalAgentGraph } from './agent-graph.js'
import { parseAgentGraphDocument } from './agent-graph-file.js'
import { AgentSettingsValidationError } from './agent-settings-error.js'

export type AgentModeSource = 'session' | 'global'
export type AgentGraphSource = 'session' | 'global'

export function conversationHasAgentModeOverride(
  index: { agentMode?: unknown } | null | undefined,
): boolean {
  if (!index || typeof index !== 'object') return false
  return Object.prototype.hasOwnProperty.call(index, 'agentMode')
}

export function conversationHasAgentGraphOverride(
  index: { agentGraph?: unknown } | null | undefined,
): boolean {
  if (!index || typeof index !== 'object') return false
  return Object.prototype.hasOwnProperty.call(index, 'agentGraph')
}

/**
 * 全局为总闸（DOC/53 §16.9）：`off` 时出站一律不走 Agent，会话无法强行打开。
 * 全局 `on` 时：会话显式 on/off 覆盖；无覆盖则继承全局 on。
 */
export function resolveEffectiveAgentMode(
  conversationIndex: { agentMode?: unknown } | null | undefined,
  globalMode: AgentMode,
): { mode: AgentMode; source: AgentModeSource } {
  if (globalMode !== 'on') {
    return { mode: 'off', source: 'global' }
  }
  if (conversationHasAgentModeOverride(conversationIndex)) {
    const raw = conversationIndex!.agentMode
    if (raw === null || raw === undefined) {
      return { mode: 'on', source: 'global' }
    }
    return { mode: normalizeAgentMode(raw), source: 'session' }
  }
  return { mode: 'on', source: 'global' }
}

export async function loadEffectiveAgentMode(
  conversationIndex: { agentMode?: unknown } | null | undefined,
  userId?: string,
): Promise<{ mode: AgentMode; source: AgentModeSource }> {
  const global = await readAgentSettingsDocument(userId)
  return resolveEffectiveAgentMode(conversationIndex, global.agentMode)
}

/**
 * 会话 `agentGraph` 整图覆盖；缺键 / null → 全局。
 * 有覆盖但非法 → 抛 `AgentSettingsValidationError`（禁止静默回落全局）。
 */
export function resolveEffectiveAgentGraph(
  conversationIndex: { agentGraph?: unknown } | null | undefined,
  globalGraph: AgentGraphDocument,
  opts?: { phaseByTool?: ReadonlyMap<string, 'read' | 'write'> },
): { graph: AgentGraphDocument; source: AgentGraphSource } {
  if (!conversationHasAgentGraphOverride(conversationIndex)) {
    return { graph: globalGraph, source: 'global' }
  }
  const raw = conversationIndex!.agentGraph
  if (raw === null || raw === undefined) {
    return { graph: globalGraph, source: 'global' }
  }
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError('session_agent_graph_invalid')
  }
  const o = raw as Record<string, unknown>
  const root = o.root
  if (
    !root ||
    typeof root !== 'object' ||
    Array.isArray(root) ||
    !Array.isArray((root as { nodes?: unknown }).nodes) ||
    (root as { nodes: unknown[] }).nodes.length === 0
  ) {
    // 空 root 不得冒充会话覆盖（否则出站静默种子、全局改动也不继承）
    throw new AgentSettingsValidationError('session_agent_graph_empty')
  }
  const parsed = parseAgentGraphDocument(
    {
      schemaVersion: AGENT_GRAPH_SCHEMA_VERSION,
      root: o.root,
      ...(o.templates !== undefined ? { templates: o.templates } : {}),
    },
    opts,
  )
  return { graph: parsed, source: 'session' }
}

export async function loadEffectiveAgentGraph(
  conversationIndex: { agentGraph?: unknown } | null | undefined,
  userId?: string,
  opts?: { phaseByTool?: ReadonlyMap<string, 'read' | 'write'> },
): Promise<{ graph: AgentGraphDocument; source: AgentGraphSource }> {
  const global = await readAgentGraphDocument(userId, opts)
  return resolveEffectiveAgentGraph(conversationIndex, global, opts)
}

/**
 * 空图 → 最小种子；非空图须已通过 validateAgentGraph（调用方负责）。
 * 禁止回退旧 buildDefaultAgentPipelinePolicy 多工具链。
 */
export function buildPolicyFromEffectiveSteps(
  steps: AgentPipelineStepConfig[],
  toolMeta: CompileToolMeta[],
  edges?: AgentFlowEdgeConfig[],
): AgentPipelinePolicy {
  if (steps.length === 0) {
    const seed = seedMinimalAgentGraph()
    return compileAgentPipelinePolicyFromSteps(
      seed.nodes,
      toolMeta,
      seed.edges,
    )
  }
  return compileAgentPipelinePolicyFromSteps(steps, toolMeta, edges)
}
