/**
 * data/{userId}/agent-graph.json 读写（DOC/53 G1 GraphDocument）。
 * 缺文件 → 空图（出站用最小种子）；不读 agent-settings 旧 steps 袋。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { getUserDataDir } from '../config.js'
import { getCurrentUserId } from '../user-context.js'
import type { PipelineAdvanceWhen, PipelineToolChoice } from './agent-pipeline-policy.js'
import { AgentSettingsValidationError } from './agent-settings-error.js'
import {
  AGENT_GRAPH_SCHEMA_VERSION,
  emptyAgentGraphDocument,
  type AgentBranchPredicate,
  type AgentFlowEdgeConfig,
  type AgentFlowPositions,
  type AgentGraphDocument,
  type AgentGraphRoot,
  type AgentGraphTemplate,
  type AgentPipelineStepConfig,
} from './agent-settings-types.js'
import {
  validateAgentGraph,
  validateAgentGraphTemplate,
  validateCompositesAgainstTemplates,
} from './agent-graph.js'

export function getAgentGraphPath(userId?: string): string {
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
  return path.join(getUserDataDir(uid), 'agent-graph.json')
}

const ADVANCE_WHEN: ReadonlySet<string> = new Set([
  'required_tools_done',
  'offer_exhausted',
  'prose_committed',
  'required_writes_done',
])

const TOOL_CHOICE: ReadonlySet<string> = new Set(['auto', 'required', 'none'])

function parseMaxCalls(
  raw: unknown,
): number | 'unlimited' | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw === 'unlimited') return raw === null ? null : 'unlimited'
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const n = Math.round(raw)
    if (n < 1) {
      throw new AgentSettingsValidationError('max_calls_invalid')
    }
    return Math.min(32, n)
  }
  throw new AgentSettingsValidationError('max_calls_invalid')
}

function parseToolStep(raw: unknown, index: number): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.kind !== 'tool') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  const toolName = typeof o.toolName === 'string' ? o.toolName.trim() : ''
  if (!toolName) {
    throw new AgentSettingsValidationError(`step_${index}_tool_name_required`)
  }
  const step: AgentPipelineStepConfig = {
    kind: 'tool',
    toolName,
  }
  if (typeof o.required === 'boolean') step.required = o.required
  const maxCalls = parseMaxCalls(o.maxCalls)
  if (maxCalls !== undefined) step.maxCalls = maxCalls
  if (typeof o.instruction === 'string') {
    step.instruction = o.instruction.slice(0, 4000)
  }
  if (typeof o.title === 'string') {
    step.title = o.title.trim().slice(0, 120)
  }
  if (o.toolChoice !== undefined) {
    if (
      typeof o.toolChoice !== 'string' ||
      !TOOL_CHOICE.has(o.toolChoice)
    ) {
      throw new AgentSettingsValidationError(`step_${index}_tool_choice_invalid`)
    }
    step.toolChoice = o.toolChoice as PipelineToolChoice
  }
  if (o.advanceWhen !== undefined) {
    if (
      typeof o.advanceWhen !== 'string' ||
      !ADVANCE_WHEN.has(o.advanceWhen)
    ) {
      throw new AgentSettingsValidationError(`step_${index}_advance_when_invalid`)
    }
    step.advanceWhen = o.advanceWhen as PipelineAdvanceWhen
  }
  return step
}

function parseProseStep(raw: unknown, index: number): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.kind !== 'prose') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  const step: AgentPipelineStepConfig = { kind: 'prose' }
  if (typeof o.instruction === 'string') {
    step.instruction = o.instruction.slice(0, 4000)
  }
  return step
}

function parseStartStep(raw: unknown, index: number): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  if ((raw as { kind?: unknown }).kind !== 'start') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  return { kind: 'start' }
}

function parseEndStep(raw: unknown, index: number): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  if ((raw as { kind?: unknown }).kind !== 'end') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  return { kind: 'end' }
}

function parseBranchPredicate(
  raw: unknown,
  index: number,
): AgentBranchPredicate | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_predicate_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.type === 'prev_tool_ok') {
    if (typeof o.ok !== 'boolean') {
      throw new AgentSettingsValidationError(`step_${index}_predicate_invalid`)
    }
    return { type: 'prev_tool_ok', ok: o.ok }
  }
  if (o.type === 'prev_node_ok') {
    if (typeof o.ok !== 'boolean') {
      throw new AgentSettingsValidationError(`step_${index}_predicate_invalid`)
    }
    return { type: 'prev_node_ok', ok: o.ok }
  }
  if (o.type === 'prev_tool_code') {
    if (typeof o.equals !== 'string') {
      throw new AgentSettingsValidationError(`step_${index}_predicate_invalid`)
    }
    return {
      type: 'prev_tool_code',
      equals: o.equals.trim().slice(0, 120),
    }
  }
  throw new AgentSettingsValidationError(`step_${index}_predicate_invalid`)
}

function parseBranchStep(raw: unknown, index: number): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.kind !== 'branch') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  if (!id) {
    throw new AgentSettingsValidationError(`step_${index}_branch_id_required`)
  }
  const step: AgentPipelineStepConfig = { kind: 'branch', id }
  if (typeof o.title === 'string') {
    step.title = o.title.trim().slice(0, 120)
  }
  const predicate = parseBranchPredicate(o.predicate, index)
  if (predicate) step.predicate = predicate
  return step
}

function parseForkStep(raw: unknown, index: number): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.kind !== 'fork') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  if (!id) {
    throw new AgentSettingsValidationError(`step_${index}_fork_id_required`)
  }
  const step: Extract<AgentPipelineStepConfig, { kind: 'fork' }> = {
    kind: 'fork',
    id,
  }
  if (typeof o.title === 'string') {
    step.title = o.title.trim().slice(0, 120)
  }
  if (o.maxStepsPerArm !== undefined) {
    if (
      typeof o.maxStepsPerArm !== 'number' ||
      !Number.isFinite(o.maxStepsPerArm) ||
      o.maxStepsPerArm < 1
    ) {
      throw new AgentSettingsValidationError(`step_${index}_fork_max_steps_invalid`)
    }
    step.maxStepsPerArm = Math.min(32, Math.floor(o.maxStepsPerArm))
  }
  return step
}

function parseJoinStep(raw: unknown, index: number): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.kind !== 'join') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  if (!id) {
    throw new AgentSettingsValidationError(`step_${index}_join_id_required`)
  }
  const step: Extract<AgentPipelineStepConfig, { kind: 'join' }> = {
    kind: 'join',
    id,
  }
  if (typeof o.title === 'string') {
    step.title = o.title.trim().slice(0, 120)
  }
  if (o.wait !== undefined) {
    if (o.wait !== 'all') {
      throw new AgentSettingsValidationError(`step_${index}_join_wait_invalid`)
    }
    step.wait = 'all'
  }
  return step
}

function parseCompositeStep(
  raw: unknown,
  index: number,
): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.kind !== 'composite') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  const templateId = typeof o.templateId === 'string' ? o.templateId.trim() : ''
  if (!id) {
    throw new AgentSettingsValidationError(`step_${index}_composite_id_required`)
  }
  if (!templateId) {
    throw new AgentSettingsValidationError(
      `step_${index}_composite_template_required`,
    )
  }
  const step: Extract<AgentPipelineStepConfig, { kind: 'composite' }> = {
    kind: 'composite',
    id,
    templateId,
  }
  if (typeof o.title === 'string') {
    step.title = o.title.trim().slice(0, 120)
  }
  return step
}

const NODE_TYPE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

function parsePluginNodeStep(
  raw: unknown,
  index: number,
): AgentPipelineStepConfig {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError(`step_${index}_invalid`)
  }
  const o = raw as Record<string, unknown>
  if (o.kind !== 'node') {
    throw new AgentSettingsValidationError(`step_${index}_kind_invalid`)
  }
  const id = typeof o.id === 'string' ? o.id.trim() : ''
  const type = typeof o.type === 'string' ? o.type.trim() : ''
  const pluginId = typeof o.pluginId === 'string' ? o.pluginId.trim() : ''
  if (!id) {
    throw new AgentSettingsValidationError(`step_${index}_node_id_required`)
  }
  if (!type || !NODE_TYPE_RE.test(type)) {
    throw new AgentSettingsValidationError(`step_${index}_node_type_invalid`)
  }
  if (!pluginId || !PLUGIN_ID_RE.test(pluginId)) {
    throw new AgentSettingsValidationError(`step_${index}_plugin_id_invalid`)
  }
  const step: AgentPipelineStepConfig = { kind: 'node', id, type, pluginId }
  if (typeof o.title === 'string') {
    step.title = o.title.trim().slice(0, 120)
  }
  return step
}

function parseEdges(raw: unknown): AgentFlowEdgeConfig[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new AgentSettingsValidationError('edges_invalid')
  }
  return raw.map((item, i) => {
    if (!item || typeof item !== 'object') {
      throw new AgentSettingsValidationError(`edge_${i}_invalid`)
    }
    const o = item as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id.trim() : ''
    const source = typeof o.source === 'string' ? o.source.trim() : ''
    const target = typeof o.target === 'string' ? o.target.trim() : ''
    if (!id || !source || !target) {
      throw new AgentSettingsValidationError(`edge_${i}_invalid`)
    }
    const edge: AgentFlowEdgeConfig = { id, source, target }
    if (o.sourceHandle === null) edge.sourceHandle = null
    else if (typeof o.sourceHandle === 'string') {
      edge.sourceHandle = o.sourceHandle.slice(0, 64)
    }
    if (o.targetHandle === null) edge.targetHandle = null
    else if (typeof o.targetHandle === 'string') {
      edge.targetHandle = o.targetHandle.slice(0, 64)
    }
    return edge
  })
}

function parsePositions(raw: unknown): AgentFlowPositions | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AgentSettingsValidationError('positions_invalid')
  }
  const out: AgentFlowPositions = {}
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const id = key.trim().slice(0, 128)
    if (!id || !val || typeof val !== 'object' || Array.isArray(val)) continue
    const x = (val as { x?: unknown }).x
    const y = (val as { y?: unknown }).y
    if (typeof x !== 'number' || !Number.isFinite(x)) continue
    if (typeof y !== 'number' || !Number.isFinite(y)) continue
    out[id] = { x, y }
  }
  return Object.keys(out).length ? out : undefined
}

/** 校验主图 nodes + templates */
export function validateAgentGraphDocument(
  nodes: AgentPipelineStepConfig[],
  phaseByTool: ReadonlyMap<string, 'read' | 'write'>,
  edges?: AgentFlowEdgeConfig[],
  templates?: AgentGraphTemplate[],
): void {
  validateAgentGraph(nodes, edges, phaseByTool)
  if (templates) {
    const seen = new Set<string>()
    for (const t of templates) {
      const id = t.id.trim()
      if (seen.has(id)) {
        throw new AgentSettingsValidationError('duplicate_template_id')
      }
      seen.add(id)
      validateAgentGraphTemplate(t, phaseByTool)
    }
  }
  validateCompositesAgainstTemplates(nodes, edges, templates)
}

function parseTemplates(
  raw: unknown,
  phaseByTool: ReadonlyMap<string, 'read' | 'write'>,
  validateSemantics: boolean,
): AgentGraphTemplate[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new AgentSettingsValidationError('templates_invalid')
  }
  const out: AgentGraphTemplate[] = []
  const seen = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object') {
      throw new AgentSettingsValidationError(`template_${i}_invalid`)
    }
    const o = item as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id.trim() : ''
    if (!id) {
      throw new AgentSettingsValidationError(`template_${i}_id_required`)
    }
    if (seen.has(id)) {
      throw new AgentSettingsValidationError('duplicate_template_id')
    }
    seen.add(id)
    if (!Array.isArray(o.nodes)) {
      throw new AgentSettingsValidationError(`template_${i}_nodes_invalid`)
    }
    const nodes: AgentPipelineStepConfig[] = o.nodes.map((st, j) =>
      parseStepItem(st, j),
    )
    const edges = parseEdges(o.edges) ?? []
    const tpl: AgentGraphTemplate = { id, nodes, edges }
    if (typeof o.title === 'string') {
      tpl.title = o.title.trim().slice(0, 120)
    }
    const positions = parsePositions(o.positions)
    if (positions) tpl.positions = positions
    if (validateSemantics) {
      validateAgentGraphTemplate(tpl, phaseByTool)
    }
    out.push(tpl)
  }
  return out
}

function parseStepItem(item: unknown, i: number): AgentPipelineStepConfig {
  if (!item || typeof item !== 'object') {
    throw new AgentSettingsValidationError(`step_${i}_invalid`)
  }
  const kind = (item as { kind?: unknown }).kind
  if (kind === 'start') return parseStartStep(item, i)
  if (kind === 'end') return parseEndStep(item, i)
  if (kind === 'prose') return parseProseStep(item, i)
  if (kind === 'tool') return parseToolStep(item, i)
  if (kind === 'branch') return parseBranchStep(item, i)
  if (kind === 'fork') return parseForkStep(item, i)
  if (kind === 'join') return parseJoinStep(item, i)
  if (kind === 'composite') return parseCompositeStep(item, i)
  if (kind === 'node') return parsePluginNodeStep(item, i)
  throw new AgentSettingsValidationError(`step_${i}_kind_invalid`)
}

function parseRoot(
  raw: unknown,
  phaseByTool: ReadonlyMap<string, 'read' | 'write'>,
  templates: AgentGraphTemplate[] | undefined,
  validateSemantics: boolean,
): AgentGraphRoot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AgentSettingsValidationError('root_invalid')
  }
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.nodes)) {
    throw new AgentSettingsValidationError('nodes_invalid')
  }
  const nodes: AgentPipelineStepConfig[] = o.nodes.map((item, i) =>
    parseStepItem(item, i),
  )
  const edges = parseEdges(o.edges) ?? []
  if (validateSemantics) {
    if (nodes.length > 0) {
      validateAgentGraphDocument(nodes, phaseByTool, edges, templates)
    } else if (templates?.length) {
      for (const t of templates) {
        validateAgentGraphTemplate(t, phaseByTool)
      }
    }
  }
  const positions = parsePositions(o.positions)
  const root: AgentGraphRoot = { nodes, edges }
  if (positions) root.positions = positions
  return root
}

/** 非法主图 → 空 nodes（出站用最小种子） */
export function sanitizeAgentGraphNodes(
  nodes: AgentPipelineStepConfig[],
  phaseByTool: ReadonlyMap<string, 'read' | 'write'>,
  edges?: AgentFlowEdgeConfig[],
): AgentPipelineStepConfig[] {
  if (nodes.length === 0) return []
  try {
    validateAgentGraph(nodes, edges, phaseByTool)
    return nodes
  } catch {
    return []
  }
}

export type ParseAgentGraphOptions = {
  phaseByTool?: ReadonlyMap<string, 'read' | 'write'>
  /**
   * true（默认）= 拓扑/模板语义校验。
   * false = 仅结构解析，允许暂时无效图落盘，避免编辑中途丢数据。
   */
  validateSemantics?: boolean
}

export function parseAgentGraphDocument(
  raw: unknown,
  opts?: ParseAgentGraphOptions,
): AgentGraphDocument {
  if (!raw || typeof raw !== 'object') {
    throw new AgentSettingsValidationError('document_invalid')
  }
  const o = raw as Record<string, unknown>
  if (o.schemaVersion !== AGENT_GRAPH_SCHEMA_VERSION) {
    throw new AgentSettingsValidationError('schema_version_invalid')
  }
  const phaseByTool = opts?.phaseByTool ?? new Map()
  const validateSemantics = opts?.validateSemantics !== false
  const templates = parseTemplates(o.templates, phaseByTool, validateSemantics)
  const root = parseRoot(o.root, phaseByTool, templates, validateSemantics)
  const doc: AgentGraphDocument = {
    schemaVersion: AGENT_GRAPH_SCHEMA_VERSION,
    root,
  }
  if (templates) doc.templates = templates
  if (typeof o.updatedAt === 'string') doc.updatedAt = o.updatedAt
  return doc
}

/**
 * 读盘。缺文件 → 空图；坏 JSON / 结构非法 → 抛错。
 * 语义无效图用 validateSemantics:false 读出原文，供编辑器保留。
 */
export async function readAgentGraphDocument(
  userId?: string,
  opts?: ParseAgentGraphOptions,
): Promise<AgentGraphDocument> {
  try {
    const p = getAgentGraphPath(userId)
    if (!existsSync(p)) return emptyAgentGraphDocument()
    const text = await readFile(p, 'utf8')
    let raw: unknown
    try {
      raw = JSON.parse(text) as unknown
    } catch {
      throw new AgentSettingsValidationError('agent_graph_json_invalid')
    }
    return parseAgentGraphDocument(raw, {
      ...opts,
      // 读盘默认宽松：磁盘上可能是编辑中的无效图
      validateSemantics: opts?.validateSemantics ?? false,
    })
  } catch (e) {
    if (
      e instanceof AgentSettingsValidationError &&
      e.message === 'user_context_required'
    ) {
      return emptyAgentGraphDocument()
    }
    if (e instanceof AgentSettingsValidationError) throw e
    throw new AgentSettingsValidationError('agent_graph_read_failed')
  }
}

export async function writeAgentGraphDocument(
  doc: AgentGraphDocument,
  userId?: string,
  opts?: ParseAgentGraphOptions,
): Promise<AgentGraphDocument> {
  const parsed = parseAgentGraphDocument(doc, {
    ...opts,
    // 写盘默认宽松：允许暂时无效拓扑，出站仍走 validate
    validateSemantics: opts?.validateSemantics ?? false,
  })
  const next: AgentGraphDocument = {
    ...parsed,
    updatedAt: new Date().toISOString(),
  }
  const uid = userId ?? getCurrentUserId()
  const dir = getUserDataDir(uid)
  await mkdir(dir, { recursive: true })
  const target = getAgentGraphPath(uid)
  const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 10)}.tmp`
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  const { rename } = await import('node:fs/promises')
  await rename(tmp, target)
  return next
}
