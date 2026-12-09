/**
 * Agent 流水线（GraphDocument）客户端导入/导出。
 * 导出带 kind 信封；导入同时接受信封与磁盘上的裸 agent-graph.json。
 */

import type {
  AgentFlowEdgeConfig,
  AgentFlowPositions,
  AgentGraphDocument,
  AgentGraphRoot,
  AgentGraphTemplate,
  AgentPipelineStepConfig,
} from '@/types/agent-settings'

export const AGENT_GRAPH_EXPORT_KIND = 'arousal-agent-graph' as const

export type AgentGraphExportEnvelope = {
  kind: typeof AGENT_GRAPH_EXPORT_KIND
  schemaVersion: 1
  exportedAt: string
  graph: {
    schemaVersion: 1
    root: AgentGraphRoot
    templates?: AgentGraphTemplate[]
  }
}

export type ParsedAgentGraphImport = {
  root: AgentGraphRoot
  templates: AgentGraphTemplate[]
}

function asRoot(raw: unknown): AgentGraphRoot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.nodes)) return null
  const root: AgentGraphRoot = {
    nodes: o.nodes as AgentPipelineStepConfig[],
    edges: Array.isArray(o.edges)
      ? (o.edges as AgentFlowEdgeConfig[])
      : [],
  }
  if (
    o.positions &&
    typeof o.positions === 'object' &&
    !Array.isArray(o.positions)
  ) {
    root.positions = o.positions as AgentFlowPositions
  }
  return root
}

function asTemplates(raw: unknown): AgentGraphTemplate[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    throw new Error('agent_graph_import_invalid')
  }
  const out: AgentGraphTemplate[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('agent_graph_import_invalid')
    }
    const t = item as Record<string, unknown>
    if (typeof t.id !== 'string' || !t.id.trim()) {
      throw new Error('agent_graph_import_invalid')
    }
    if (!Array.isArray(t.nodes)) {
      throw new Error('agent_graph_import_invalid')
    }
    const tpl: AgentGraphTemplate = {
      id: t.id.trim(),
      nodes: t.nodes as AgentPipelineStepConfig[],
      edges: Array.isArray(t.edges)
        ? (t.edges as AgentFlowEdgeConfig[])
        : [],
    }
    if (typeof t.title === 'string') tpl.title = t.title
    if (
      t.positions &&
      typeof t.positions === 'object' &&
      !Array.isArray(t.positions)
    ) {
      tpl.positions = t.positions as AgentFlowPositions
    }
    out.push(tpl)
  }
  return out
}

/** 从导出信封或裸 GraphDocument 解析 */
export function parseAgentGraphImport(raw: unknown): ParsedAgentGraphImport {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('agent_graph_import_invalid')
  }
  const o = raw as Record<string, unknown>

  if (o.kind === AGENT_GRAPH_EXPORT_KIND) {
    if (o.schemaVersion !== 1) {
      throw new Error('agent_graph_import_schema')
    }
    const g = o.graph
    if (!g || typeof g !== 'object' || Array.isArray(g)) {
      throw new Error('agent_graph_import_invalid')
    }
    const go = g as Record<string, unknown>
    if (go.schemaVersion !== 1) {
      throw new Error('agent_graph_import_schema')
    }
    const root = asRoot(go.root)
    if (!root) throw new Error('agent_graph_import_invalid')
    return { root, templates: asTemplates(go.templates) }
  }

  // 裸 agent-graph.json
  if (o.schemaVersion === 1 && o.root) {
    const root = asRoot(o.root)
    if (!root) throw new Error('agent_graph_import_invalid')
    return { root, templates: asTemplates(o.templates) }
  }

  throw new Error('agent_graph_import_invalid')
}

export function buildAgentGraphExport(input: {
  nodes: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions?: AgentFlowPositions
  templates?: AgentGraphTemplate[]
}): AgentGraphExportEnvelope {
  const root: AgentGraphRoot = {
    nodes: JSON.parse(JSON.stringify(input.nodes)) as AgentPipelineStepConfig[],
    edges: JSON.parse(JSON.stringify(input.edges)) as AgentFlowEdgeConfig[],
  }
  if (input.positions && Object.keys(input.positions).length > 0) {
    root.positions = JSON.parse(
      JSON.stringify(input.positions),
    ) as AgentFlowPositions
  }
  const templates = input.templates?.length
    ? (JSON.parse(JSON.stringify(input.templates)) as AgentGraphTemplate[])
    : undefined
  return {
    kind: AGENT_GRAPH_EXPORT_KIND,
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    graph: {
      schemaVersion: 1,
      root,
      ...(templates ? { templates } : {}),
    },
  }
}

export function downloadAgentGraphExport(
  envelope: AgentGraphExportEnvelope,
  filename = 'agent-graph.json',
): void {
  const blob = new Blob([`${JSON.stringify(envelope, null, 2)}\n`], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** 供类型收窄：导出信封可当 GraphDocument 子集校验 */
export function toAgentGraphDocument(
  parsed: ParsedAgentGraphImport,
): AgentGraphDocument {
  return {
    schemaVersion: 1,
    root: parsed.root,
    ...(parsed.templates.length > 0 ? { templates: parsed.templates } : {}),
  }
}
