/**
 * Agent 编排：steps 袋 + edges + positions ↔ Vue Flow（DOC/53 §17.11）。
 * 执行序只由边决定；坐标仅布局。
 */

import type { Edge, Node } from '@xyflow/vue'
import type {
  AgentFlowEdgeConfig,
  AgentFlowPositions,
  AgentGraphTemplate,
  AgentPipelineStepConfig,
} from '@/types/agent-settings'

export const AGENT_FLOW_NODE_TOOL = 'agentTool'
export const AGENT_FLOW_NODE_PROSE = 'agentProse'
export const AGENT_FLOW_NODE_BRANCH = 'agentBranch'
export const AGENT_FLOW_NODE_FORK = 'agentFork'
export const AGENT_FLOW_NODE_JOIN = 'agentJoin'
export const AGENT_FLOW_NODE_COMPOSITE = 'agentComposite'
export const AGENT_FLOW_NODE_PLUGIN = 'agentPluginNode'
export const AGENT_FLOW_NODE_START = 'agentStart'
export const AGENT_FLOW_NODE_END = 'agentEnd'

export type AgentFlowNodeData = {
  step: AgentPipelineStepConfig
  phase?: 'read' | 'write'
  label: string
}

export type AgentFlowNode = Node<AgentFlowNodeData>

const X_BASE = 120
const Y_GAP = 120

export function stepNodeId(step: AgentPipelineStepConfig): string {
  if (step.kind === 'start') return 'start'
  if (step.kind === 'end') return 'end'
  if (step.kind === 'prose') return 'prose'
  if (step.kind === 'branch') return `branch:${step.id}`
  if (step.kind === 'fork') return `fork:${step.id}`
  if (step.kind === 'join') return `join:${step.id}`
  if (step.kind === 'composite') return `composite:${step.id}`
  if (step.kind === 'node') return `node:${step.id}`
  return `tool:${step.toolName}`
}

/** 系统样例子图（仅结构，无业务 tool · 与服务端 seedSampleBranchTemplate 对齐） */
export function seedSampleBranchTemplate(): AgentGraphTemplate {
  return {
    id: 'sample-branch',
    title: 'Sample condition',
    nodes: [
      { kind: 'start' },
      {
        kind: 'branch',
        id: 'sample_br',
        predicate: { type: 'prev_node_ok', ok: true },
      },
      { kind: 'end' },
    ],
    edges: [
      { id: 'e-s-br', source: 'start', target: 'branch:sample_br' },
      {
        id: 'e-br-then',
        source: 'branch:sample_br',
        target: 'end',
        sourceHandle: 'then',
      },
      {
        id: 'e-br-else',
        source: 'branch:sample_br',
        target: 'end',
        sourceHandle: 'else',
      },
    ],
    positions: {
      start: { x: X_BASE, y: 0 },
      'branch:sample_br': { x: X_BASE, y: Y_GAP },
      end: { x: X_BASE, y: Y_GAP * 2 },
    },
  }
}

/** 空子图骨架：start → end（用户再连 tool/branch/node） */
export function seedEmptyTemplate(id: string, title?: string): AgentGraphTemplate {
  return {
    id,
    ...(title ? { title } : {}),
    nodes: [{ kind: 'start' }, { kind: 'end' }],
    edges: [{ id: 'e-start-end', source: 'start', target: 'end' }],
    positions: {
      start: { x: X_BASE, y: 0 },
      end: { x: X_BASE, y: Y_GAP },
    },
  }
}

/** 最小可用图：开始 → 正文 → 结束 */
export function seedMinimalAgentGraph(): {
  nodes: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions: AgentFlowPositions
} {
  return {
    nodes: [{ kind: 'start' }, { kind: 'prose' }, { kind: 'end' }],
    edges: [
      { id: 'e-start-prose', source: 'start', target: 'prose' },
      { id: 'e-prose-end', source: 'prose', target: 'end' },
    ],
    positions: {
      start: { x: X_BASE, y: 0 },
      prose: { x: X_BASE, y: Y_GAP },
      end: { x: X_BASE, y: Y_GAP * 2 },
    },
  }
}

function withEdgeDefaults(edge: Edge): Edge {
  return {
    ...edge,
    selectable: true,
    focusable: true,
    deletable: true,
    interactionWidth: 24,
  }
}

/** 按给定节点 id 顺序生成链式边 */
export function buildChainEdges(nodeIds: string[]): Edge[] {
  const edges: Edge[] = []
  for (let i = 0; i < nodeIds.length - 1; i++) {
    const a = nodeIds[i]!
    const b = nodeIds[i + 1]!
    edges.push(
      withEdgeDefaults({
        id: `e-${a}-${b}`,
        source: a,
        target: b,
      }),
    )
  }
  return edges
}

export function stepsToFlowElements(
  steps: AgentPipelineStepConfig[],
  opts: {
    phaseOf: (toolName: string) => 'read' | 'write' | undefined
    proseLabel: string
    branchLabel: string
    forkLabel?: string
    joinLabel?: string
    compositeLabel?: string
    startLabel?: string
    endLabel?: string
    /** 画布显示标题（人机 i18n）；缺省回退 step.title / 名 */
    labelOf?: (step: AgentPipelineStepConfig) => string
    edges?: AgentFlowEdgeConfig[]
    positions?: AgentFlowPositions
    /**
     * 无显式边时是否按 steps 顺序自动串链。
     * 仅预览缺边时使用；有边后勿再强制。
     */
    autoChain?: boolean
  },
): { nodes: AgentFlowNode[]; edges: Edge[] } {
  const positions = opts.positions ?? {}
  const nodes: AgentFlowNode[] = steps.map((step, i) => {
    const id = stepNodeId(step)
    const saved = positions[id]
    const position = saved
      ? { x: saved.x, y: saved.y }
      : { x: X_BASE, y: i * Y_GAP }
    const customLabel = opts.labelOf?.(step)?.trim()
    if (step.kind === 'start') {
      return {
        id,
        type: AGENT_FLOW_NODE_START,
        position,
        data: {
          step,
          label: customLabel || opts.startLabel || 'Start',
        },
        deletable: false,
      }
    }
    if (step.kind === 'end') {
      return {
        id,
        type: AGENT_FLOW_NODE_END,
        position,
        data: {
          step,
          label: customLabel || opts.endLabel || 'End',
        },
        deletable: false,
      }
    }
    if (step.kind === 'prose') {
      return {
        id,
        type: AGENT_FLOW_NODE_PROSE,
        position,
        data: { step, label: customLabel || opts.proseLabel },
        deletable: false,
      }
    }
    if (step.kind === 'branch') {
      return {
        id,
        type: AGENT_FLOW_NODE_BRANCH,
        position,
        data: {
          step,
          label: customLabel || step.title?.trim() || opts.branchLabel,
        },
        deletable: true,
      }
    }
    if (step.kind === 'fork') {
      return {
        id,
        type: AGENT_FLOW_NODE_FORK,
        position,
        data: {
          step,
          label: customLabel || step.title?.trim() || opts.forkLabel || 'Fork',
        },
        deletable: true,
      }
    }
    if (step.kind === 'join') {
      return {
        id,
        type: AGENT_FLOW_NODE_JOIN,
        position,
        data: {
          step,
          label: customLabel || step.title?.trim() || opts.joinLabel || 'Join',
        },
        deletable: true,
      }
    }
    if (step.kind === 'composite') {
      return {
        id,
        type: AGENT_FLOW_NODE_COMPOSITE,
        position,
        data: {
          step,
          label:
            customLabel ||
            step.title?.trim() ||
            opts.compositeLabel ||
            step.templateId,
        },
        deletable: true,
      }
    }
    if (step.kind === 'node') {
      return {
        id,
        type: AGENT_FLOW_NODE_PLUGIN,
        position,
        data: {
          step,
          label: customLabel || step.title?.trim() || step.type,
        },
        deletable: true,
      }
    }
    return {
      id,
      type: AGENT_FLOW_NODE_TOOL,
      position,
      data: {
        step,
        phase: opts.phaseOf(step.toolName),
        label: customLabel || step.title?.trim() || step.toolName,
      },
      deletable: true,
    }
  })

  const idSet = new Set(nodes.map((n) => n.id))
  if (opts.edges && opts.edges.length > 0) {
    const edges: Edge[] = []
    for (const e of opts.edges) {
      if (!idSet.has(e.source) || !idSet.has(e.target)) continue
      edges.push(
        withEdgeDefaults({
          id: e.id,
          source: e.source,
          target: e.target,
          ...(e.sourceHandle != null
            ? { sourceHandle: String(e.sourceHandle) }
            : {}),
          ...(e.targetHandle != null
            ? { targetHandle: String(e.targetHandle) }
            : {}),
        }),
      )
    }
    return { nodes, edges }
  }

  if (opts.autoChain) {
    return { nodes, edges: buildChainEdges(nodes.map((n) => n.id)) }
  }
  return { nodes, edges: [] }
}

/** 与服务端 walkForkArmToJoin 对齐 */
function walkForkArmLocal(
  startId: string,
  byId: Map<string, AgentPipelineStepConfig>,
  outs: Map<string, AgentFlowEdgeConfig[]>,
): { joinId: string } | { error: string } {
  const armSteps: AgentPipelineStepConfig[] = []
  let cur = startId
  const seen = new Set<string>()
  for (let guard = 0; guard < 64; guard++) {
    if (seen.has(cur)) return { error: 'errForkArmInvalid' }
    seen.add(cur)
    const step = byId.get(cur)
    if (!step) return { error: 'errEdgeEndpoint' }
    if (step.kind === 'join') {
      if (armSteps.length === 0) return { error: 'errForkArmEmpty' }
      return { joinId: stepNodeId(step) }
    }
    if (step.kind !== 'tool' && step.kind !== 'node') {
      return { error: 'errForkArmInvalid' }
    }
    armSteps.push(step)
    const next = outs.get(cur) ?? []
    if (next.length !== 1) return { error: 'errForkArmInvalid' }
    cur = next[0]!.target
  }
  return { error: 'errForkArmInvalid' }
}

/**
 * 保存用结构校验（与服务端 validateAgentGraph 对齐）：允许 branch 双出边、fork 多出边；
 * 成功时带回自 start 可达节点 id，供「仅校验可达集上的未知工具」。
 */
export function validateMainPathLocal(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[],
): { error: string } | { pathIds: string[] } {
  if (steps.length === 0) return { pathIds: [] }
  const startN = steps.filter((s) => s.kind === 'start').length
  const endN = steps.filter((s) => s.kind === 'end').length
  const proseN = steps.filter((s) => s.kind === 'prose').length
  if (startN !== 1 || endN !== 1 || proseN !== 1) {
    return { error: 'errGraphSkeleton' }
  }
  const byId = new Map(steps.map((s) => [stepNodeId(s), s] as const))
  const outs = new Map<string, AgentFlowEdgeConfig[]>()
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      return { error: 'errEdgeEndpoint' }
    }
    const list = outs.get(e.source) ?? []
    list.push(e)
    outs.set(e.source, list)
  }
  for (const e of edges) {
    if (e.target === 'start') return { error: 'errStartIncoming' }
    if (e.source === 'end') return { error: 'errEndOutgoing' }
  }
  for (const [id, outEdges] of outs) {
    const step = byId.get(id)
    if (!step) continue
    if (step.kind === 'branch') {
      if (outEdges.length > 2) return { error: 'errBranchTooManyOuts' }
      continue
    }
    if (step.kind === 'fork') continue
    if (outEdges.length > 1) return { error: 'errNonBranchMultiOut' }
  }

  const reachable = new Set<string>()
  const queue = ['start']
  reachable.add('start')
  while (queue.length) {
    const cur = queue.shift()!
    for (const e of outs.get(cur) ?? []) {
      if (reachable.has(e.target)) continue
      reachable.add(e.target)
      queue.push(e.target)
    }
  }
  if (!reachable.has('prose')) return { error: 'errProseNotOnPath' }
  if (!reachable.has('end')) return { error: 'errGraphPathBroken' }

  for (const id of reachable) {
    const step = byId.get(id)
    if (!step || step.kind !== 'branch') continue
    const outEdges = outs.get(id) ?? []
    if (outEdges.length === 0) return { error: 'errBranchNoOuts' }
    if (outEdges.length === 2) {
      const thenN = outEdges.filter((e) => e.sourceHandle === 'then').length
      const elseN = outEdges.filter((e) => e.sourceHandle === 'else').length
      if (thenN !== 1 || elseN !== 1) return { error: 'errBranchHandlesRequired' }
    }
  }

  const indeg = new Map<string, number>()
  const ins = new Map<string, AgentFlowEdgeConfig[]>()
  for (const e of edges) {
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1)
    const list = ins.get(e.target) ?? []
    list.push(e)
    ins.set(e.target, list)
  }
  const joinOwnerFork = new Map<string, string>()
  for (const id of reachable) {
    const step = byId.get(id)
    if (!step) continue
    if (step.kind === 'join') {
      if ((indeg.get(id) ?? 0) < 2) return { error: 'errJoinTooFewIns' }
      if ((outs.get(id)?.length ?? 0) > 1) return { error: 'errJoinTooManyOuts' }
      continue
    }
    if (step.kind !== 'fork') continue
    const outEdges = outs.get(id) ?? []
    if (outEdges.length < 2) return { error: 'errForkTooFewOuts' }
    let sharedJoin: string | null = null
    for (const edge of outEdges) {
      const arm = walkForkArmLocal(edge.target, byId, outs)
      if ('error' in arm) return { error: arm.error }
      if (sharedJoin === null) sharedJoin = arm.joinId
      else if (sharedJoin !== arm.joinId) return { error: 'errForkArmsJoinMismatch' }
    }
    if (sharedJoin) {
      const prev = joinOwnerFork.get(sharedJoin)
      if (prev && prev !== id) return { error: 'errJoinMultipleForks' }
      joinOwnerFork.set(sharedJoin, id)
    }
  }
  for (const [joinId, forkId] of joinOwnerFork) {
    for (const ie of ins.get(joinId) ?? []) {
      let cur = ie.source
      const seen = new Set<string>()
      let ok = false
      for (let g = 0; g < 64; g++) {
        if (seen.has(cur)) break
        seen.add(cur)
        if (cur === forkId) {
          ok = true
          break
        }
        const s = byId.get(cur)
        if (!s || s.kind === 'branch' || s.kind === 'join' || s.kind === 'start') {
          break
        }
        const preds = ins.get(cur) ?? []
        if (preds.length !== 1) break
        cur = preds[0]!.source
      }
      if (!ok) return { error: 'errJoinPredNotFromFork' }
    }
  }
  for (const id of reachable) {
    if (byId.get(id)?.kind !== 'join') continue
    if (!joinOwnerFork.has(id)) return { error: 'errJoinWithoutFork' }
  }

  const color = new Map<string, 0 | 1 | 2>()
  const visit = (u: string): string | null => {
    color.set(u, 1)
    for (const e of outs.get(u) ?? []) {
      if (!reachable.has(e.target)) continue
      const c = color.get(e.target) ?? 0
      if (c === 1) return 'errGraphCycle'
      if (c === 0) {
        const err = visit(e.target)
        if (err) return err
      }
    }
    color.set(u, 2)
    return null
  }
  for (const id of reachable) {
    if ((color.get(id) ?? 0) === 0) {
      const err = visit(id)
      if (err) return { error: err }
    }
  }

  const fromProse = new Set<string>()
  const q2 = ['prose']
  fromProse.add('prose')
  while (q2.length) {
    const cur = q2.shift()!
    for (const e of outs.get(cur) ?? []) {
      if (fromProse.has(e.target)) continue
      fromProse.add(e.target)
      q2.push(e.target)
    }
  }
  if (!fromProse.has('end')) return { error: 'errProseNotBeforeEnd' }

  return { pathIds: [...reachable] }
}

/**
 * 子图模板校验（与服务端 validateAgentGraphTemplate 对齐）：
 * start+end、无 prose / composite / fork·join；start 可达 end。
 */
export function validateTemplateLocal(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[],
): { error: string } | { pathIds: string[] } {
  if (steps.length === 0) return { error: 'errTemplateSteps' }
  const startN = steps.filter((s) => s.kind === 'start').length
  const endN = steps.filter((s) => s.kind === 'end').length
  const proseN = steps.filter((s) => s.kind === 'prose').length
  if (startN !== 1 || endN !== 1) return { error: 'errTemplateSkeleton' }
  if (proseN > 0) return { error: 'errTemplateProseForbidden' }
  const seenTools = new Set<string>()
  const seenBranch = new Set<string>()
  const seenNodeIds = new Set<string>()
  for (const s of steps) {
    if (s.kind === 'composite' || s.kind === 'fork' || s.kind === 'join') {
      return { error: 'errTemplateKindForbidden' }
    }
    if (s.kind === 'tool') {
      if (seenTools.has(s.toolName)) return { error: 'errDuplicateTool' }
      seenTools.add(s.toolName)
    } else if (s.kind === 'branch') {
      if (seenBranch.has(s.id)) return { error: 'errDuplicateBranch' }
      seenBranch.add(s.id)
    } else if (s.kind === 'node') {
      if (seenNodeIds.has(s.id)) return { error: 'errDuplicateNodeId' }
      seenNodeIds.add(s.id)
    }
  }
  const byId = new Map(steps.map((s) => [stepNodeId(s), s] as const))
  if (byId.size !== steps.length) return { error: 'errDuplicateTool' }
  const outs = new Map<string, AgentFlowEdgeConfig[]>()
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      return { error: 'errEdgeEndpoint' }
    }
    const list = outs.get(e.source) ?? []
    list.push(e)
    outs.set(e.source, list)
  }
  for (const e of edges) {
    if (e.target === 'start') return { error: 'errStartIncoming' }
    if (e.source === 'end') return { error: 'errEndOutgoing' }
  }
  for (const [id, outEdges] of outs) {
    const step = byId.get(id)
    if (!step) continue
    if (step.kind === 'branch') {
      if (outEdges.length > 2) return { error: 'errBranchTooManyOuts' }
      continue
    }
    if (outEdges.length > 1) return { error: 'errNonBranchMultiOut' }
  }
  const reachable = new Set<string>(['start'])
  const queue = ['start']
  while (queue.length) {
    const cur = queue.shift()!
    for (const e of outs.get(cur) ?? []) {
      if (reachable.has(e.target)) continue
      reachable.add(e.target)
      queue.push(e.target)
    }
  }
  if (!reachable.has('end')) return { error: 'errTemplatePathBroken' }
  for (const id of reachable) {
    const step = byId.get(id)
    if (!step || step.kind !== 'branch') continue
    const outEdges = outs.get(id) ?? []
    if (outEdges.length === 0) return { error: 'errBranchNoOuts' }
    if (outEdges.length === 2) {
      const thenN = outEdges.filter((e) => e.sourceHandle === 'then').length
      const elseN = outEdges.filter((e) => e.sourceHandle === 'else').length
      if (thenN !== 1 || elseN !== 1) return { error: 'errBranchHandlesRequired' }
    }
  }
  const color = new Map<string, 0 | 1 | 2>()
  const visit = (u: string): string | null => {
    color.set(u, 1)
    for (const e of outs.get(u) ?? []) {
      if (!reachable.has(e.target)) continue
      const c = color.get(e.target) ?? 0
      if (c === 1) return 'errGraphCycle'
      if (c === 0) {
        const err = visit(e.target)
        if (err) return err
      }
    }
    color.set(u, 2)
    return null
  }
  for (const id of reachable) {
    if ((color.get(id) ?? 0) === 0) {
      const err = visit(id)
      if (err) return { error: err }
    }
  }
  return { pathIds: [...reachable] }
}

/**
 * 导出边与坐标；步骤顺序保留 orderIds（不因拖拽 y 重排）。
 */
export function flowToStepsAndEdges(
  nodes: AgentFlowNode[],
  edges: Edge[],
  opts?: { orderIds?: string[] },
): {
  steps: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions: AgentFlowPositions
} {
  const byId = new Map(nodes.map((n) => [n.id, n] as const))
  const steps: AgentPipelineStepConfig[] = []
  const used = new Set<string>()
  for (const id of opts?.orderIds ?? []) {
    const n = byId.get(id)
    if (!n) continue
    steps.push(n.data.step)
    used.add(id)
  }
  for (const n of nodes) {
    if (used.has(n.id)) continue
    steps.push(n.data.step)
  }
  const outEdges: AgentFlowEdgeConfig[] = edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
  }))
  const positions: AgentFlowPositions = {}
  for (const n of nodes) {
    positions[n.id] = { x: n.position.x, y: n.position.y }
  }
  return { steps, edges: outEdges, positions }
}
