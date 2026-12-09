/**
 * Agent 图：节点袋 + 边；Start↝Prose↝End（DOC/53 §17.11 / G5）。
 * 保存校验允许 branch 双出边；线性 walk 仅用于无分支编译。
 */

import { AgentSettingsValidationError } from './agent-settings-error.js'
import type {
  AgentFlowEdgeConfig,
  AgentFlowPositions,
  AgentGraphTemplate,
  AgentPipelineStepConfig,
} from './agent-settings-types.js'

export function agentStepNodeId(step: AgentPipelineStepConfig): string {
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

/** 默认种子：开始 → 正文 → 结束（非旧多工具默认链） */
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
      start: { x: 120, y: 0 },
      prose: { x: 120, y: 120 },
      end: { x: 120, y: 240 },
    },
  }
}

export function indexAgentSteps(
  steps: AgentPipelineStepConfig[],
): Map<string, AgentPipelineStepConfig> {
  const map = new Map<string, AgentPipelineStepConfig>()
  for (const s of steps) {
    const id = agentStepNodeId(s)
    if (map.has(id)) {
      throw new AgentSettingsValidationError(`duplicate_node_id:${id}`)
    }
    map.set(id, s)
  }
  return map
}

export function agentEdgeAdjacency(
  edges: AgentFlowEdgeConfig[],
): Map<string, AgentFlowEdgeConfig[]> {
  const out = new Map<string, AgentFlowEdgeConfig[]>()
  for (const e of edges) {
    const list = out.get(e.source) ?? []
    list.push(e)
    out.set(e.source, list)
  }
  return out
}

function indegreeMap(
  edges: AgentFlowEdgeConfig[],
): Map<string, number> {
  const indeg = new Map<string, number>()
  for (const e of edges) {
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1)
    if (!indeg.has(e.source)) indeg.set(e.source, indeg.get(e.source) ?? 0)
  }
  return indeg
}

function isBranchStep(
  step: AgentPipelineStepConfig | undefined,
): boolean {
  return step?.kind === 'branch'
}

/** fork 臂子图（不含外层汇合 join；指向该 join 的边仍保留在 armEdges 里供改挂） */
export type ForkArmWalkOk = {
  ok: true
  joinId: string
  entryId: string
  armSteps: AgentPipelineStepConfig[]
  armEdges: AgentFlowEdgeConfig[]
}

/**
 * fork 臂：从入口收集子图直至外层 join。
 * 允许 tool|node|branch|fork|join（嵌套 fork 须先汇到内层 join，再继续走向外层 join）。
 * 所有路径的对外出口必须是同一 join；禁止 start/end/prose/composite；禁止 phase=write 工具。
 */
export function walkForkArmToJoin(
  startId: string,
  byId: Map<string, AgentPipelineStepConfig>,
  outs: Map<string, AgentFlowEdgeConfig[]>,
  phaseByTool?: ReadonlyMap<string, 'read' | 'write'>,
): ForkArmWalkOk | { ok: false; code: string } {
  const entry = byId.get(startId)
  if (!entry) return { ok: false, code: 'edge_endpoint_missing' }
  if (entry.kind === 'join') return { ok: false, code: 'fork_arm_empty' }

  const armStepById = new Map<string, AgentPipelineStepConfig>()
  const armEdges: AgentFlowEdgeConfig[] = []
  const edgeKeys = new Set<string>()

  const addStep = (s: AgentPipelineStepConfig): void => {
    const id = agentStepNodeId(s)
    if (!armStepById.has(id)) armStepById.set(id, s)
  }
  const addEdge = (e: AgentFlowEdgeConfig): void => {
    const k = `${e.id}\0${e.source}\0${e.target}\0${e.sourceHandle ?? ''}`
    if (edgeKeys.has(k)) return
    edgeKeys.add(k)
    armEdges.push(e)
  }

  const walk = (
    id: string,
    pathSeen: Set<string>,
  ): { ok: true; joinId: string } | { ok: false; code: string } => {
    if (pathSeen.has(id)) return { ok: false, code: 'fork_arm_invalid' }
    const s = byId.get(id)
    if (!s) return { ok: false, code: 'edge_endpoint_missing' }

    if (s.kind === 'join') {
      return { ok: true, joinId: agentStepNodeId(s) }
    }
    if (
      s.kind === 'start' ||
      s.kind === 'end' ||
      s.kind === 'prose' ||
      s.kind === 'composite'
    ) {
      return { ok: false, code: 'fork_arm_invalid' }
    }

    const nextSeen = new Set(pathSeen)
    nextSeen.add(id)

    if (s.kind === 'fork') {
      addStep(s)
      const forkOuts = outs.get(id) ?? []
      if (forkOuts.length < 2) return { ok: false, code: 'fork_too_few_outs' }
      let innerJoin: string | null = null
      for (const e of forkOuts) {
        addEdge(e)
        const inner = walkForkArmToJoin(e.target, byId, outs, phaseByTool)
        if (!inner.ok) return inner
        if (innerJoin === null) innerJoin = inner.joinId
        else if (innerJoin !== inner.joinId) {
          return { ok: false, code: 'fork_arms_join_mismatch' }
        }
        for (const st of inner.armSteps) addStep(st)
        for (const ed of inner.armEdges) addEdge(ed)
      }
      const joinStep = byId.get(innerJoin!)
      if (!joinStep || joinStep.kind !== 'join') {
        return { ok: false, code: 'fork_arm_invalid' }
      }
      addStep(joinStep)
      const joinOuts = outs.get(innerJoin!) ?? []
      if (joinOuts.length !== 1) return { ok: false, code: 'fork_arm_invalid' }
      addEdge(joinOuts[0]!)
      return walk(joinOuts[0]!.target, nextSeen)
    }

    if (s.kind === 'branch') {
      addStep(s)
      const branchOuts = outs.get(id) ?? []
      if (branchOuts.length === 0) return { ok: false, code: 'branch_no_outs' }
      if (branchOuts.length > 2) {
        return { ok: false, code: 'branch_too_many_outs' }
      }
      if (branchOuts.length === 2) {
        const thenN = branchOuts.filter((e) => e.sourceHandle === 'then').length
        const elseN = branchOuts.filter((e) => e.sourceHandle === 'else').length
        if (thenN !== 1 || elseN !== 1) {
          return { ok: false, code: 'branch_handles_required' }
        }
      }
      let joinId: string | null = null
      for (const e of branchOuts) {
        addEdge(e)
        const r = walk(e.target, nextSeen)
        if (!r.ok) return r
        if (joinId === null) joinId = r.joinId
        else if (joinId !== r.joinId) {
          return { ok: false, code: 'fork_arms_join_mismatch' }
        }
      }
      return { ok: true, joinId: joinId! }
    }

    if (s.kind !== 'tool' && s.kind !== 'node') {
      return { ok: false, code: 'fork_arm_invalid' }
    }
    // 有相位表且标明 write → 拒绝；无表时不放行「看起来像 write」——交给运行时 toolMeta 再拦
    if (s.kind === 'tool' && phaseByTool?.get(s.toolName) === 'write') {
      return { ok: false, code: 'fork_arm_write_forbidden' }
    }
    addStep(s)
    const next = outs.get(id) ?? []
    if (next.length !== 1) return { ok: false, code: 'fork_arm_invalid' }
    addEdge(next[0]!)
    return walk(next[0]!.target, nextSeen)
  }

  const result = walk(startId, new Set())
  if (!result.ok) return result
  if (armStepById.size === 0) return { ok: false, code: 'fork_arm_empty' }
  return {
    ok: true,
    joinId: result.joinId,
    entryId: startId,
    armSteps: [...armStepById.values()],
    armEdges,
  }
}

/** 解析 fork 的全部并行臂（校验已通过时供运行时使用） */
export function collectForkArms(
  forkNodeId: string,
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[],
):
  | {
      ok: true
      joinId: string
      arms: {
        armId: string
        entryId: string
        steps: AgentPipelineStepConfig[]
        edges: AgentFlowEdgeConfig[]
      }[]
    }
  | { ok: false; code: string } {
  const byId = indexAgentSteps(steps)
  const outs = agentEdgeAdjacency(edges)
  const outEdges = outs.get(forkNodeId) ?? []
  if (outEdges.length < 2) return { ok: false, code: 'fork_too_few_outs' }
  const arms: {
    armId: string
    entryId: string
    steps: AgentPipelineStepConfig[]
    edges: AgentFlowEdgeConfig[]
  }[] = []
  let joinId: string | null = null
  for (let i = 0; i < outEdges.length; i++) {
    const edge = outEdges[i]!
    const walked = walkForkArmToJoin(edge.target, byId, outs)
    if (!walked.ok) return { ok: false, code: walked.code }
    if (joinId === null) joinId = walked.joinId
    else if (joinId !== walked.joinId) {
      return { ok: false, code: 'fork_arms_join_mismatch' }
    }
    // 仅序号：模型/审计用；路由靠 entryId。嵌套 fork 时由各自 collect 独立编号
    arms.push({
      armId: `arm${i}`,
      entryId: walked.entryId,
      steps: walked.armSteps,
      edges: walked.armEdges,
    })
  }
  return { ok: true, joinId: joinId!, arms }
}

/**
 * 保存用结构校验：允许 branch 多出边；非 branch 至多一出边。
 * 要求从 start 出发能到达 prose 与 end（可经不同支路）。
 */
export function validateAgentGraph(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[] | undefined,
  phaseByTool: ReadonlyMap<string, 'read' | 'write'>,
): void {
  if (steps.length === 0) return

  const startCount = steps.filter((s) => s.kind === 'start').length
  const endCount = steps.filter((s) => s.kind === 'end').length
  const proseCount = steps.filter((s) => s.kind === 'prose').length
  if (startCount !== 1 || endCount !== 1 || proseCount !== 1) {
    throw new AgentSettingsValidationError('graph_skeleton_required')
  }

  const seenTools = new Set<string>()
  const seenBranchIds = new Set<string>()
  const seenForkIds = new Set<string>()
  const seenJoinIds = new Set<string>()
  const seenCompositeIds = new Set<string>()
  const seenNodeIds = new Set<string>()
  for (const s of steps) {
    if (s.kind === 'tool') {
      if (seenTools.has(s.toolName)) {
        throw new AgentSettingsValidationError('duplicate_tool_in_pipeline')
      }
      seenTools.add(s.toolName)
    } else if (s.kind === 'branch') {
      if (seenBranchIds.has(s.id)) {
        throw new AgentSettingsValidationError('duplicate_branch_id')
      }
      seenBranchIds.add(s.id)
    } else if (s.kind === 'fork') {
      if (seenForkIds.has(s.id)) {
        throw new AgentSettingsValidationError('duplicate_fork_id')
      }
      seenForkIds.add(s.id)
      if (
        s.maxStepsPerArm !== undefined &&
        (typeof s.maxStepsPerArm !== 'number' ||
          !Number.isFinite(s.maxStepsPerArm) ||
          s.maxStepsPerArm < 1)
      ) {
        throw new AgentSettingsValidationError('fork_max_steps_invalid')
      }
    } else if (s.kind === 'join') {
      if (seenJoinIds.has(s.id)) {
        throw new AgentSettingsValidationError('duplicate_join_id')
      }
      seenJoinIds.add(s.id)
      if (s.wait !== undefined && s.wait !== 'all') {
        throw new AgentSettingsValidationError('join_wait_invalid')
      }
    } else if (s.kind === 'composite') {
      if (seenCompositeIds.has(s.id)) {
        throw new AgentSettingsValidationError('duplicate_composite_id')
      }
      seenCompositeIds.add(s.id)
      if (!s.templateId.trim()) {
        throw new AgentSettingsValidationError('composite_template_required')
      }
    } else if (s.kind === 'node') {
      if (seenNodeIds.has(s.id)) {
        throw new AgentSettingsValidationError('duplicate_node_id')
      }
      seenNodeIds.add(s.id)
    }
  }

  const edgeList = edges ?? []
  const byId = indexAgentSteps(steps)
  for (const e of edgeList) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      throw new AgentSettingsValidationError('edge_endpoint_missing')
    }
  }

  const outs = agentEdgeAdjacency(edgeList)
  const indeg = indegreeMap(edgeList)
  if ((indeg.get('start') ?? 0) > 0) {
    throw new AgentSettingsValidationError('start_has_incoming')
  }
  if ((outs.get('end')?.length ?? 0) > 0) {
    throw new AgentSettingsValidationError('end_has_outgoing')
  }

  for (const [id, outEdges] of outs) {
    const step = byId.get(id)
    if (!step) continue
    if (isBranchStep(step)) {
      if (outEdges.length > 2) {
        throw new AgentSettingsValidationError('branch_too_many_outs')
      }
      continue
    }
    if (step.kind === 'fork') {
      // 出边数量在可达集校验中要求 ≥2
      continue
    }
    if (outEdges.length > 1) {
      throw new AgentSettingsValidationError('non_branch_multi_out')
    }
  }

  // BFS：从 start 可达的节点（branch 展开全部出边）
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
  if (!reachable.has('prose')) {
    throw new AgentSettingsValidationError('prose_not_on_main_path')
  }
  if (!reachable.has('end')) {
    throw new AgentSettingsValidationError('graph_path_broken')
  }

  // 可达 branch：禁止 0 出边；双出边须带互斥 then/else handle
  for (const id of reachable) {
    const step = byId.get(id)
    if (!step || !isBranchStep(step)) continue
    const outEdges = outs.get(id) ?? []
    if (outEdges.length === 0) {
      throw new AgentSettingsValidationError('branch_no_outs')
    }
    if (outEdges.length === 2) {
      const thenN = outEdges.filter((e) => e.sourceHandle === 'then').length
      const elseN = outEdges.filter((e) => e.sourceHandle === 'else').length
      if (thenN !== 1 || elseN !== 1) {
        throw new AgentSettingsValidationError('branch_handles_required')
      }
    }
  }

  // 入边索引：用于 join 前驱必须来自某 fork 臂
  const ins = new Map<string, AgentFlowEdgeConfig[]>()
  for (const e of edgeList) {
    const list = ins.get(e.target) ?? []
    list.push(e)
    ins.set(e.target, list)
  }

  // 可达 fork/join：各臂子图汇同一 join（臂内可 branch / 嵌套 fork）
  const joinOwnerFork = new Map<string, string>()
  const joinArmNodeIds = new Map<string, Set<string>>()
  for (const id of reachable) {
    const step = byId.get(id)
    if (!step) continue
    if (step.kind === 'join') {
      if ((indeg.get(id) ?? 0) < 2) {
        throw new AgentSettingsValidationError('join_too_few_ins')
      }
      if ((outs.get(id)?.length ?? 0) > 1) {
        throw new AgentSettingsValidationError('join_too_many_outs')
      }
      continue
    }
    if (step.kind !== 'fork') continue
    const outEdges = outs.get(id) ?? []
    if (outEdges.length < 2) {
      throw new AgentSettingsValidationError('fork_too_few_outs')
    }
    let sharedJoinId: string | null = null
    const armNodes = new Set<string>()
    for (const edge of outEdges) {
      const arm = walkForkArmToJoin(edge.target, byId, outs, phaseByTool)
      if (!arm.ok) {
        throw new AgentSettingsValidationError(arm.code)
      }
      if (sharedJoinId === null) sharedJoinId = arm.joinId
      else if (sharedJoinId !== arm.joinId) {
        throw new AgentSettingsValidationError('fork_arms_join_mismatch')
      }
      for (const st of arm.armSteps) {
        armNodes.add(agentStepNodeId(st))
      }
    }
    if (sharedJoinId) {
      const prev = joinOwnerFork.get(sharedJoinId)
      if (prev && prev !== id) {
        throw new AgentSettingsValidationError('join_multiple_forks')
      }
      joinOwnerFork.set(sharedJoinId, id)
      joinArmNodeIds.set(sharedJoinId, armNodes)
    }
  }

  // join 入边源须落在所属 fork 的某臂子图内（禁止图外 branch 双路冒充 join）
  for (const [joinId] of joinOwnerFork) {
    const armNodes = joinArmNodeIds.get(joinId) ?? new Set()
    const inEdges = ins.get(joinId) ?? []
    for (const ie of inEdges) {
      if (!armNodes.has(ie.source)) {
        throw new AgentSettingsValidationError('join_pred_not_from_fork')
      }
    }
  }

  // 可达 join 必须有所属 fork（禁止孤立 join 仅靠多入边）
  for (const id of reachable) {
    if (byId.get(id)?.kind !== 'join') continue
    if (!joinOwnerFork.has(id)) {
      throw new AgentSettingsValidationError('join_without_fork')
    }
  }

  // 可达子图有向环检测（DFS 三色）
  const color = new Map<string, 0 | 1 | 2>()
  const visit = (u: string): void => {
    color.set(u, 1)
    for (const e of outs.get(u) ?? []) {
      if (!reachable.has(e.target)) continue
      const c = color.get(e.target) ?? 0
      if (c === 1) {
        throw new AgentSettingsValidationError('graph_cycle')
      }
      if (c === 0) visit(e.target)
    }
    color.set(u, 2)
  }
  for (const id of reachable) {
    if ((color.get(id) ?? 0) === 0) visit(id)
  }

  // 从 start 到 end 的任一条简单路径上 prose 须出现在 end 之前：
  // 用「end 的祖先中含 prose」近似：prose 可达 end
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
  if (!fromProse.has('end')) {
    throw new AgentSettingsValidationError('prose_not_before_end')
  }

  if (phaseByTool.size > 0) {
    for (const id of reachable) {
      const s = byId.get(id)
      if (!s || s.kind !== 'tool') continue
      if (!phaseByTool.has(s.toolName)) {
        throw new AgentSettingsValidationError(`unknown_tool:${s.toolName}`)
      }
    }
  }
}

/**
 * 自 start 沿唯一出边走到 end（无分支图 / 编译用）。
 * 遇非 branch 多出边或 branch 多出边均失败——分支图请用图运行时。
 */
export function walkMainPath(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[],
): AgentPipelineStepConfig[] {
  const byId = indexAgentSteps(steps)
  if (!byId.has('start') || !byId.has('prose') || !byId.has('end')) {
    throw new AgentSettingsValidationError('graph_skeleton_required')
  }
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      throw new AgentSettingsValidationError('edge_endpoint_missing')
    }
  }
  const outs = agentEdgeAdjacency(edges)
  const indeg = indegreeMap(edges)
  if ((indeg.get('start') ?? 0) > 0) {
    throw new AgentSettingsValidationError('start_has_incoming')
  }
  if ((outs.get('end')?.length ?? 0) > 0) {
    throw new AgentSettingsValidationError('end_has_outgoing')
  }

  const path: AgentPipelineStepConfig[] = []
  const seen = new Set<string>()
  let cur = 'start'
  for (;;) {
    if (seen.has(cur)) {
      throw new AgentSettingsValidationError('graph_cycle')
    }
    seen.add(cur)
    const step = byId.get(cur)
    if (!step) throw new AgentSettingsValidationError('edge_endpoint_missing')
    path.push(step)
    if (cur === 'end') break
    const nextEdges = outs.get(cur) ?? []
    if (nextEdges.length === 0) {
      throw new AgentSettingsValidationError('graph_path_broken')
    }
    if (nextEdges.length > 1) {
      throw new AgentSettingsValidationError('branch_execution_not_ready')
    }
    cur = nextEdges[0]!.target
  }

  const proseIdx = path.findIndex((s) => s.kind === 'prose')
  if (proseIdx < 0) {
    throw new AgentSettingsValidationError('prose_not_on_main_path')
  }
  const endIdx = path.findIndex((s) => s.kind === 'end')
  if (proseIdx >= endIdx) {
    throw new AgentSettingsValidationError('prose_not_before_end')
  }
  return path
}

export function graphHasBranchOrNode(
  steps: AgentPipelineStepConfig[],
): boolean {
  return steps.some((s) => s.kind === 'branch' || s.kind === 'node')
}

/** 自 start 沿全部出边 BFS 可达的节点 id */
export function reachableNodeIdsFromStart(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[],
): Set<string> {
  const byId = indexAgentSteps(steps)
  if (!byId.has('start')) return new Set()
  const outs = agentEdgeAdjacency(edges)
  const reachable = new Set<string>(['start'])
  const queue = ['start']
  while (queue.length) {
    const cur = queue.shift()!
    for (const e of outs.get(cur) ?? []) {
      if (!byId.has(e.target) || reachable.has(e.target)) continue
      reachable.add(e.target)
      queue.push(e.target)
    }
  }
  return reachable
}

/**
 * 可达集含 branch / node / fork / join / composite → 须用图游标运行时。
 */
export function needsAgentGraphRuntime(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[] | undefined,
): boolean {
  if (steps.length === 0) return false
  const byId = indexAgentSteps(steps)
  const reachable = reachableNodeIdsFromStart(steps, edges ?? [])
  for (const id of reachable) {
    const s = byId.get(id)
    if (
      s?.kind === 'branch' ||
      s?.kind === 'node' ||
      s?.kind === 'fork' ||
      s?.kind === 'join' ||
      s?.kind === 'composite'
    ) {
      return true
    }
  }
  return false
}

/** 子图模板：start+end、无 prose、禁止嵌套 composite/fork/join */
export function validateAgentGraphTemplate(
  template: AgentGraphTemplate,
  phaseByTool: ReadonlyMap<string, 'read' | 'write'>,
): void {
  const id = template.id?.trim()
  if (!id) throw new AgentSettingsValidationError('template_id_required')
  const steps = template.nodes
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new AgentSettingsValidationError('template_steps_invalid')
  }
  const startN = steps.filter((s) => s.kind === 'start').length
  const endN = steps.filter((s) => s.kind === 'end').length
  const proseN = steps.filter((s) => s.kind === 'prose').length
  if (startN !== 1 || endN !== 1) {
    throw new AgentSettingsValidationError('template_skeleton_required')
  }
  if (proseN > 0) {
    throw new AgentSettingsValidationError('template_prose_forbidden')
  }
  const seenTools = new Set<string>()
  const seenBranchIds = new Set<string>()
  const seenNodeIds = new Set<string>()
  for (const s of steps) {
    if (
      s.kind === 'composite' ||
      s.kind === 'fork' ||
      s.kind === 'join'
    ) {
      throw new AgentSettingsValidationError('template_kind_forbidden')
    }
    if (s.kind === 'tool') {
      if (seenTools.has(s.toolName)) {
        throw new AgentSettingsValidationError('duplicate_tool_in_pipeline')
      }
      seenTools.add(s.toolName)
    } else if (s.kind === 'branch') {
      if (seenBranchIds.has(s.id)) {
        throw new AgentSettingsValidationError('duplicate_branch_id')
      }
      seenBranchIds.add(s.id)
    } else if (s.kind === 'node') {
      if (seenNodeIds.has(s.id)) {
        throw new AgentSettingsValidationError('duplicate_node_id')
      }
      seenNodeIds.add(s.id)
    }
  }
  // 「start 可达 end」+ 非 branch 单出边 + branch handles + 环检测
  const byId = indexAgentSteps(steps)
  const edgeList = template.edges ?? []
  for (const e of edgeList) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      throw new AgentSettingsValidationError('edge_endpoint_missing')
    }
  }
  const outs = agentEdgeAdjacency(edgeList)
  const indeg = new Map<string, number>()
  for (const e of edgeList) {
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1)
  }
  if ((indeg.get('start') ?? 0) > 0) {
    throw new AgentSettingsValidationError('start_has_incoming')
  }
  if ((outs.get('end')?.length ?? 0) > 0) {
    throw new AgentSettingsValidationError('end_has_outgoing')
  }
  for (const [nid, outEdges] of outs) {
    const step = byId.get(nid)
    if (!step) continue
    if (step.kind === 'branch') {
      if (outEdges.length > 2) {
        throw new AgentSettingsValidationError('branch_too_many_outs')
      }
      continue
    }
    if (outEdges.length > 1) {
      throw new AgentSettingsValidationError('non_branch_multi_out')
    }
  }
  const reachable = new Set<string>(['start'])
  const q = ['start']
  while (q.length) {
    const cur = q.shift()!
    for (const e of outs.get(cur) ?? []) {
      if (reachable.has(e.target)) continue
      reachable.add(e.target)
      q.push(e.target)
    }
  }
  if (!reachable.has('end')) {
    throw new AgentSettingsValidationError('template_path_broken')
  }
  for (const nid of reachable) {
    const step = byId.get(nid)
    if (!step || step.kind !== 'branch') continue
    const outEdges = outs.get(nid) ?? []
    if (outEdges.length === 0) {
      throw new AgentSettingsValidationError('branch_no_outs')
    }
    if (outEdges.length === 2) {
      const thenN = outEdges.filter((e) => e.sourceHandle === 'then').length
      const elseN = outEdges.filter((e) => e.sourceHandle === 'else').length
      if (thenN !== 1 || elseN !== 1) {
        throw new AgentSettingsValidationError('branch_handles_required')
      }
    }
  }
  // 可达子图有向环（与主图 validateAgentGraph 一致）
  const color = new Map<string, 0 | 1 | 2>()
  const visit = (u: string): void => {
    color.set(u, 1)
    for (const e of outs.get(u) ?? []) {
      if (!reachable.has(e.target)) continue
      const c = color.get(e.target) ?? 0
      if (c === 1) {
        throw new AgentSettingsValidationError('graph_cycle')
      }
      if (c === 0) visit(e.target)
    }
    color.set(u, 2)
  }
  for (const nid of reachable) {
    if ((color.get(nid) ?? 0) === 0) visit(nid)
  }
  if (phaseByTool.size > 0) {
    for (const nid of reachable) {
      const s = byId.get(nid)
      if (!s || s.kind !== 'tool') continue
      if (!phaseByTool.has(s.toolName)) {
        throw new AgentSettingsValidationError(`unknown_tool:${s.toolName}`)
      }
    }
  }
}

/** 主图 composite 须引用已校验的模板 id */
export function validateCompositesAgainstTemplates(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[] | undefined,
  templates: AgentGraphTemplate[] | undefined,
): void {
  const byTpl = new Map(
    (templates ?? []).map((t) => [t.id.trim(), t] as const),
  )
  const byId = indexAgentSteps(steps)
  const reachable = reachableNodeIdsFromStart(steps, edges ?? [])
  for (const nid of reachable) {
    const s = byId.get(nid)
    if (!s || s.kind !== 'composite') continue
    const tid = s.templateId.trim()
    if (!byTpl.has(tid)) {
      throw new AgentSettingsValidationError(`unknown_template:${tid}`)
    }
  }
}

/** 系统样例：仅结构（start→branch→end），无业务 tool 名 */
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
      start: { x: 120, y: 0 },
      'branch:sample_br': { x: 120, y: 120 },
      end: { x: 120, y: 240 },
    },
  }
}

/** 可达集含 kind:node → 出站须 conversationId 以 dispatch runNode */
export function needsAgentNodeDispatch(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[] | undefined,
): boolean {
  if (steps.length === 0) return false
  const byId = indexAgentSteps(steps)
  const reachable = reachableNodeIdsFromStart(steps, edges ?? [])
  for (const id of reachable) {
    if (byId.get(id)?.kind === 'node') return true
  }
  return false
}

/** 可达 fork → 出站须 conversationId（子臂 tool 走 dispatch） */
export function needsAgentForkDispatch(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[] | undefined,
): boolean {
  if (steps.length === 0) return false
  const byId = indexAgentSteps(steps)
  const reachable = reachableNodeIdsFromStart(steps, edges ?? [])
  for (const id of reachable) {
    if (byId.get(id)?.kind === 'fork') return true
  }
  return false
}

/** 主路径上可进 loop 的步骤（仅线性图） */
export function mainPathRunnableSteps(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[] | undefined,
): Extract<AgentPipelineStepConfig, { kind: 'tool' | 'prose' }>[] {
  const path = walkMainPath(steps, edges ?? [])
  return path.filter(
    (s): s is Extract<AgentPipelineStepConfig, { kind: 'tool' | 'prose' }> =>
      s.kind === 'tool' || s.kind === 'prose',
  )
}
