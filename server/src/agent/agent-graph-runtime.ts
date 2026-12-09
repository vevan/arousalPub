/**
 * 图游标运行时（DOC/53 G5/G6/G3）：沿 edges 推进；branch / node / fork·join / composite。
 * 对 loop 暴露与 AgentPipelineRuntime 同形 API。
 */

import {
  agentEdgeAdjacency,
  agentStepNodeId,
  collectForkArms,
  indexAgentSteps,
} from './agent-graph.js'
import type {
  AgentBranchPredicate,
  AgentFlowEdgeConfig,
  AgentGraphTemplate,
  AgentPipelineStepConfig,
} from './agent-settings-types.js'
import {
  SUBAGENT_MAX_STEPS_PER_ARM_DEFAULT,
  type SubAgentArmResult,
} from './agent-subagent-types.js'
import type { CompileToolMeta } from './agent-settings-compile.js'
import {
  isToolCallBudgetExhausted,
  toolCallBudgetRemaining,
  resolveToolMaxCallsPerTurn,
} from './agent-tool-budget.js'
import type {
  AgentPipelinePolicy,
  PipelineStage,
  PipelineToolChoice,
  ToolOfferRule,
} from './agent-pipeline-policy.js'
import type {
  AgentPipelineRuntime,
  PipelineAssertResult,
} from './agent-pipeline-runtime.js'
import type { AgentToolDefinition } from './types.js'
import type { AgentToolPhase } from './agent-prose-phase.js'

export type GraphRunNodeFn = (
  step: Extract<AgentPipelineStepConfig, { kind: 'node' }>,
) => Promise<
  | { ok: true; outputs: Record<string, unknown> }
  | { ok: false; code: string; detail?: string }
>

/** 父 loop 注入：并行跑 fork 各臂完整子 agent loop */
export type GraphRunParallelArmsFn = (spec: {
  forkId: string
  joinId: string
  arms: {
    armId: string
    entryId: string
    steps: AgentPipelineStepConfig[]
    edges: import('./agent-settings-types.js').AgentFlowEdgeConfig[]
  }[]
  maxStepsPerArm: number
}) => Promise<
  | { ok: true; results: SubAgentArmResult[]; stepsUsedTotal: number }
  | {
      ok: false
      code: string
      detail?: string
      results: SubAgentArmResult[]
      stepsUsedTotal?: number
    }
>

function singleOut(
  outs: Map<string, AgentFlowEdgeConfig[]>,
  id: string,
): AgentFlowEdgeConfig | undefined {
  const list = outs.get(id) ?? []
  return list.length === 1 ? list[0] : undefined
}

function pickBranchEdge(
  outs: Map<string, AgentFlowEdgeConfig[]>,
  branchId: string,
  takeThen: boolean,
): AgentFlowEdgeConfig | undefined {
  const list = outs.get(branchId) ?? []
  if (list.length === 0) return undefined
  if (list.length === 1) return list[0]
  const thenE = list.find((e) => e.sourceHandle === 'then')
  const elseE = list.find((e) => e.sourceHandle === 'else')
  // 双出边禁止回落到同一条：缺 handle 时返回 undefined（保存校验应已拒）
  if (!thenE || !elseE) return undefined
  return takeThen ? thenE : elseE
}

function evalPredicate(
  predicate: AgentBranchPredicate | undefined,
  ctx: {
    lastToolOk: boolean | null
    lastToolCode: string | null
    lastNodeOk: boolean | null
  },
): boolean {
  const p = predicate ?? { type: 'prev_node_ok' as const, ok: true }
  if (p.type === 'prev_node_ok') {
    // 无前序 node → 视为 ok=false（null 不匹配 true）
    const nodeOk = ctx.lastNodeOk === true
    return nodeOk === p.ok
  }
  if (p.type === 'prev_tool_ok') {
    const toolOk = ctx.lastToolOk === true
    return toolOk === p.ok
  }
  return (ctx.lastToolCode ?? '') === p.equals
}

function resolveMaxCalls(
  step: Extract<AgentPipelineStepConfig, { kind: 'tool' }>,
  meta: CompileToolMeta | undefined,
): number {
  if (step.maxCalls === 'unlimited') return Number.POSITIVE_INFINITY
  if (typeof step.maxCalls === 'number' && Number.isFinite(step.maxCalls)) {
    return step.maxCalls
  }
  if (meta) return meta.maxCallsPerTurn
  return resolveToolMaxCallsPerTurn({ name: step.toolName })
}

/**
 * 图 policy 预览：单 stage，禁止把互斥双臂编成顺序步骤。
 */
export function buildGraphPolicyPreview(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[],
): AgentPipelinePolicy {
  const byId = indexAgentSteps(steps)
  const outs = agentEdgeAdjacency(edges)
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
  const toolNames: string[] = []
  let branchCount = 0
  for (const id of reachable) {
    const step = byId.get(id)
    if (!step) continue
    if (step.kind === 'tool') toolNames.push(step.toolName)
    if (step.kind === 'branch') branchCount += 1
  }
  const uniq = [...new Set(toolNames)]
  let forkCount = 0
  for (const id of reachable) {
    if (byId.get(id)?.kind === 'fork') forkCount += 1
  }
  const arms =
    branchCount > 0
      ? ` ${branchCount} condition node(s); branch arms are mutually exclusive.`
      : ''
  const forks =
    forkCount > 0
      ? ` ${forkCount} fork node(s); parallel sub-agent arms join before continuing.`
      : ''
  return {
    schemaVersion: 1,
    stages: [
      {
        id: 'graph',
        kind: 'prose',
        step: 1,
        title: 'Graph cursor runtime',
        instruction:
          `Executed by graph cursor (not a linear stage list).${arms}${forks}` +
          (uniq.length
            ? ` Tools on graph (not order): ${uniq.join(', ')}.`
            : ''),
        offer: [],
        toolChoice: 'none',
        advanceWhen: 'prose_committed',
      },
    ],
  }
}

function stageForTool(
  step: Extract<AgentPipelineStepConfig, { kind: 'tool' }>,
  meta: CompileToolMeta | undefined,
  stepNum: number,
): PipelineStage {
  const phase: AgentToolPhase = meta?.phase ?? 'read'
  const maxCalls = resolveMaxCalls(step, meta)
  const required =
    step.required === true ||
    (step.required !== false && phase === 'write')
  return {
    id: phase === 'write' ? `write:${step.toolName}` : `tool:${step.toolName}`,
    kind: phase === 'write' ? 'write' : 'tool',
    step: stepNum,
    title: step.title?.trim() || step.toolName,
    instruction:
      step.instruction?.trim() ||
      (phase === 'write'
        ? `Call ONLY the tool "${step.toolName}" now to apply write/mutate updates.`
        : `Call ONLY the tool "${step.toolName}" now. Do not write the user-facing reply yet.`),
    offer: [{ toolName: step.toolName, required, maxCalls }],
    toolChoice: step.toolChoice ?? 'required',
    advanceWhen:
      phase === 'write'
        ? required
          ? 'required_writes_done'
          : 'offer_exhausted'
        : required
          ? 'required_tools_done'
          : 'offer_exhausted',
  }
}

const END_STAGE: PipelineStage = {
  id: 'end',
  kind: 'prose',
  step: 99,
  title: 'Done',
  instruction: '',
  offer: [],
  toolChoice: 'none',
  advanceWhen: 'prose_committed',
}

/** branch 谓词上下文；composite 子图可独立一份，退出时回写父图 */
export type GraphPredicateState = {
  lastToolOk: boolean | null
  lastToolCode: string | null
  lastNodeOk: boolean | null
}

export type AgentGraphRuntime = AgentPipelineRuntime & {
  drainForkJoinResults: () => SubAgentArmResult[] | null
  noteParentStepConsumed: (n?: number) => void
  parentStepsRemaining: () => number
  isSharedBudgetExhausted: () => boolean
}

export function createAgentGraphRuntime(opts: {
  steps: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  toolDefinitions: AgentToolDefinition[]
  toolMeta: CompileToolMeta[]
  defaultsByTool?: ReadonlyMap<string, number>
  runNode: GraphRunNodeFn
  /** G6：父 chat-agent-run 注入；缺省则遇 fork settleFault */
  runParallelArms?: GraphRunParallelArmsFn
  /** 父 loop maxSteps；用于 fork 配额 */
  parentMaxSteps?: number
  /** G3：composite 展开用的模板库 */
  templates?: AgentGraphTemplate[]
  /** 可选共享谓词状态（composite 子 runtime：入口继承父袋快照，退出写回） */
  sharedPredicate?: GraphPredicateState
  /**
   * 与父图共享工具调用计数（composite 同回合配额连续累计；勿与 fork 臂混用）
   */
  sharedCallCounts?: {
    successful: Map<string, number>
    attempt: Map<string, number>
  }
}): AgentGraphRuntime {
  const byId = indexAgentSteps(opts.steps)
  const outs = agentEdgeAdjacency(opts.edges)
  const templatesById = new Map(
    (opts.templates ?? []).map((t) => [t.id.trim(), t] as const),
  )
  const defsByName = new Map(
    opts.toolDefinitions.map((d) => [d.function.name, d] as const),
  )
  const metaByName = new Map(
    opts.toolMeta.map((t) => [t.name.trim(), t] as const),
  )
  const defaults = opts.defaultsByTool ?? new Map<string, number>()
  const policy = buildGraphPolicyPreview(opts.steps, opts.edges)

  let cursor = 'start'
  let proseCommitted = false
  let announcedCursor: string | null = null
  let stepCounter = 0
  const pred: GraphPredicateState = opts.sharedPredicate ?? {
    lastToolOk: null,
    lastToolCode: null,
    lastNodeOk: null,
  }
  const successfulCalls =
    opts.sharedCallCounts?.successful ?? new Map<string, number>()
  const attemptCalls =
    opts.sharedCallCounts?.attempt ?? new Map<string, number>()
  /**
   * 共享预算已消耗（fork 子 loop 步数 + 父 loop 步）。
   * 勿用 Math.max(parentStepIndex, stepIndex)：子 loop 消耗后父 stepIndex 仍从 0 起。
   */
  let stepsConsumed = 0
  const parentMaxStepsBudget = clampPositiveInt(opts.parentMaxSteps ?? 12, 12)
  let pendingForkJoinResults: SubAgentArmResult[] | null = null
  let settleFaultCode: string | null = null
  /** 已成功跑过的 fork（防 settle 重入） */
  const completedForkIds = new Set<string>()
  /** 已成功越过的 composite（防 advance 失败后重入重复执行） */
  const completedCompositeIds = new Set<string>()
  /** G3：展开中的 composite 子图 runtime（模板禁止嵌套 composite → 单层） */
  let activeChild: AgentGraphRuntime | null = null
  let activeChildPred: GraphPredicateState | null = null
  let activeCompositeId: string | null = null

  const childLive = (): AgentGraphRuntime | null => {
    if (!activeChild) return null
    if (activeChild.currentStage().id === 'end') return null
    return activeChild
  }

  const successCount = (name: string): number =>
    successfulCalls.get(name.trim()) ?? 0
  const attemptCount = (name: string): number =>
    attemptCalls.get(name.trim()) ?? 0

  const currentStep = (): AgentPipelineStepConfig | undefined =>
    byId.get(cursor)

  const maxFor = (rule: ToolOfferRule): number => {
    if (typeof rule.maxCalls === 'number' && Number.isFinite(rule.maxCalls)) {
      return rule.maxCalls
    }
    if (rule.maxCalls === Number.POSITIVE_INFINITY) {
      return Number.POSITIVE_INFINITY
    }
    return defaults.get(rule.toolName.trim()) ?? resolveToolMaxCallsPerTurn({
      name: rule.toolName,
    })
  }

  const isExhausted = (rule: ToolOfferRule): boolean => {
    const max = maxFor(rule)
    if (!Number.isFinite(max)) return false
    if (rule.required === true) {
      return isToolCallBudgetExhausted(max, successCount(rule.toolName))
    }
    return isToolCallBudgetExhausted(max, attemptCount(rule.toolName))
  }

  const buildCurrentStage = (): PipelineStage => {
    const step = currentStep()
    if (!step || step.kind === 'end') return END_STAGE
    if (step.kind === 'prose') {
      return {
        id: 'prose',
        kind: 'prose',
        step: stepCounter || 1,
        title: 'User-facing reply',
        instruction:
          step.instruction?.trim() ||
          'Write the full user-facing reply as assistant content now. No tools are available in this step.',
        offer: [],
        toolChoice: 'none',
        advanceWhen: 'prose_committed',
      }
    }
    if (step.kind === 'tool') {
      return stageForTool(step, metaByName.get(step.toolName), stepCounter || 1)
    }
    // start / node / branch / fork / join / composite 应被 settle 掉；兜底空 offer
    return {
      id: agentStepNodeId(step),
      kind: 'tool',
      step: stepCounter || 1,
      title: 'Settling',
      instruction: '',
      offer: [],
      toolChoice: 'none',
      advanceWhen: 'required_tools_done',
    }
  }

  const advanceFrom = (id: string): boolean => {
    const edge = singleOut(outs, id)
    if (!edge) return false
    cursor = edge.target
    return true
  }

  let settleStuck = false

  const latchFault = (code: string): void => {
    settleFaultCode = code
    settleStuck = true
  }

  /** 子图已到 end：写回谓词并推进父游标越过 composite */
  const popCompositeIfDone = (): boolean => {
    if (!activeChild || !activeCompositeId || !activeChildPred) return false
    if (activeChild.currentStage().id !== 'end') return false
    // 子袋入口已继承父快照；此处全量写回（含子图内更新）
    pred.lastToolOk = activeChildPred.lastToolOk
    pred.lastToolCode = activeChildPred.lastToolCode
    pred.lastNodeOk = activeChildPred.lastNodeOk
    const cid = activeCompositeId
    activeChild = null
    activeChildPred = null
    activeCompositeId = null
    if (!advanceFrom(cid)) {
      latchFault('composite_no_out')
      return true
    }
    completedCompositeIds.add(cid)
    return true
  }

  const settlePending = async (): Promise<void> => {
    // 已闩锁的故障：禁止清零后重试（否则会重复跑 fork 臂）
    if (settleFaultCode) {
      settleStuck = true
      return
    }
    settleStuck = false

    if (activeChild) {
      await activeChild.settlePending()
      const childFault = activeChild.settleFault?.() ?? null
      if (childFault) {
        latchFault(childFault)
        return
      }
      if (!popCompositeIfDone()) {
        // 子图停在 tool 等，交给父 loop
        return
      }
      if (settleFaultCode || settleStuck) return
      // 已弹出 → 继续父图 settle
    }

    for (let guard = 0; guard < 64; guard++) {
      const step = currentStep()
      if (!step) {
        settleStuck = true
        return
      }
      if (step.kind === 'start') {
        if (!advanceFrom('start')) {
          settleStuck = true
          return
        }
        continue
      }
      if (step.kind === 'end') return
      if (step.kind === 'tool' || step.kind === 'prose') return
      if (step.kind === 'node') {
        const result = await opts.runNode(step)
        if (!result.ok) {
          // 调度/权限等失败：中止 settle，勿当成 outputs.ok=false 走业务 else 臂
          pred.lastNodeOk = false
          settleStuck = true
          return
        }
        const outOk = result.outputs.ok
        pred.lastNodeOk = typeof outOk === 'boolean' ? outOk : true
        if (!advanceFrom(agentStepNodeId(step))) {
          settleStuck = true
          return
        }
        continue
      }
      if (step.kind === 'branch') {
        const takeThen = evalPredicate(step.predicate, pred)
        const edge = pickBranchEdge(outs, agentStepNodeId(step), takeThen)
        if (!edge) {
          settleStuck = true
          return
        }
        cursor = edge.target
        continue
      }
      if (step.kind === 'composite') {
        const cid = agentStepNodeId(step)
        if (completedCompositeIds.has(cid)) {
          latchFault('composite_reentered')
          return
        }
        const tid = step.templateId.trim()
        const tpl = templatesById.get(tid)
        if (!tpl) {
          latchFault(`unknown_template:${tid || '?'}`)
          return
        }
        if (activeChild) {
          latchFault('composite_reentered')
          return
        }
        // 继承父图谓词，使模板内 branch 可见 composite 前一步
        const childPred: GraphPredicateState = {
          lastToolOk: pred.lastToolOk,
          lastToolCode: pred.lastToolCode,
          lastNodeOk: pred.lastNodeOk,
        }
        const child = createAgentGraphRuntime({
          steps: tpl.nodes,
          edges: tpl.edges ?? [],
          toolDefinitions: opts.toolDefinitions,
          toolMeta: opts.toolMeta,
          defaultsByTool: opts.defaultsByTool,
          runNode: opts.runNode,
          parentMaxSteps: Math.max(1, parentMaxStepsBudget - stepsConsumed),
          sharedPredicate: childPred,
          sharedCallCounts: {
            successful: successfulCalls,
            attempt: attemptCalls,
          },
          // 模板禁止 fork/composite：不传 templates / runParallelArms
        })
        activeChild = child
        activeChildPred = childPred
        activeCompositeId = cid
        await child.settlePending()
        const childFault = child.settleFault?.() ?? null
        if (childFault) {
          latchFault(childFault)
          return
        }
        if (!popCompositeIfDone()) {
          return
        }
        if (settleFaultCode || settleStuck) return
        continue
      }
      if (step.kind === 'fork') {
        const forkId = agentStepNodeId(step)
        if (completedForkIds.has(forkId)) {
          latchFault('fork_reentered')
          return
        }
        if (!opts.runParallelArms) {
          latchFault('fork_runner_missing')
          return
        }
        const collected = collectForkArms(forkId, opts.steps, opts.edges)
        if (!collected.ok) {
          latchFault(collected.code)
          return
        }
        const maxStepsPerArm =
          typeof step.maxStepsPerArm === 'number' && step.maxStepsPerArm >= 1
            ? step.maxStepsPerArm
            : SUBAGENT_MAX_STEPS_PER_ARM_DEFAULT
        if (parentMaxStepsBudget - stepsConsumed < collected.arms.length) {
          latchFault('fork_quota_exhausted')
          return
        }
        const ran = await opts.runParallelArms({
          forkId,
          joinId: collected.joinId,
          arms: collected.arms,
          maxStepsPerArm,
        })
        // 成功或失败都挂 pending，供审计 drain（失败臂亦可能有部分轨迹）
        if (ran.results.length > 0) {
          pendingForkJoinResults = ran.results
        }
        if (!ran.ok) {
          stepsConsumed +=
            typeof ran.stepsUsedTotal === 'number'
              ? ran.stepsUsedTotal
              : ran.results.reduce((a, r) => a + r.stepsUsed, 0)
          latchFault(ran.code)
          return
        }
        stepsConsumed += ran.stepsUsedTotal
        completedForkIds.add(forkId)
        // 跳过臂节点：游标落到 join 再向下
        cursor = collected.joinId
        if (!advanceFrom(collected.joinId)) {
          settleStuck = true
          return
        }
        continue
      }
      if (step.kind === 'join') {
        // 正常路径由 fork 执行后 advance；单独落到 join 视为结构错误
        latchFault('join_without_fork')
        return
      }
      settleStuck = true
      return
    }
    settleStuck = true
  }

  const offerToolDefinitions = (): AgentToolDefinition[] | undefined => {
    const stage = buildCurrentStage()
    if (stage.offer.length === 0) return undefined
    const out: AgentToolDefinition[] = []
    for (const rule of stage.offer) {
      if (isExhausted(rule)) continue
      const def = defsByName.get(rule.toolName)
      if (def) out.push(def)
    }
    return out.length > 0 ? out : undefined
  }

  const missingRequiredInStage = (stage: PipelineStage): string[] =>
    stage.offer
      .filter((r) => r.required === true)
      .map((r) => r.toolName)
      .filter((n) => successCount(n) < 1)

  const toolChoice = (): PipelineToolChoice => {
    const stage = buildCurrentStage()
    const offered = offerToolDefinitions()
    if (!offered || offered.length === 0) return 'none'
    if (stage.toolChoice === 'none') return 'none'
    if (stage.toolChoice === 'required') {
      if (missingRequiredInStage(stage).length === 0) return 'auto'
      return 'required'
    }
    return stage.toolChoice
  }

  const assertCallAllowed = (toolName: string): PipelineAssertResult => {
    const name = toolName.trim()
    const stage = buildCurrentStage()
    const rule = stage.offer.find((r) => r.toolName.trim() === name)
    if (!rule) {
      const allowed = stage.offer.map((r) => r.toolName).join(', ')
      return {
        ok: false,
        code: 'pipeline_stage_rejected',
        detail: `Graph cursor ${cursor}: call only [${allowed || 'none'}]. Got "${name}".`,
      }
    }
    if (!defsByName.has(name)) {
      return {
        ok: false,
        code: 'tool_not_in_stage',
        detail: `Tool ${name} is not registered`,
      }
    }
    if (isExhausted(rule)) {
      const max = maxFor(rule)
      const used =
        rule.required === true ? successCount(name) : attemptCount(name)
      return {
        ok: false,
        code: 'tool_call_limit',
        detail: `Tool ${name} already reached max calls this turn (remaining=${toolCallBudgetRemaining(max, used)})`,
      }
    }
    return { ok: true }
  }

  const bumpAttempt = (toolName: string): void => {
    const name = toolName.trim()
    if (!name) return
    attemptCalls.set(name, attemptCount(name) + 1)
  }

  const tryAdvanceAfterToolFailure = (stage: PipelineStage): void => {
    // 正文后 write：失败不跳过（由 loop missingPostProse 继续 nudge）
    if (stage.kind === 'write') return
    // 可选读：次数耗尽才跳过；成功推进见 onToolSuccess
    if (stage.advanceWhen !== 'offer_exhausted') return
    if (!stage.offer.every((r) => isExhausted(r))) return
    advanceFrom(cursor)
  }

  const onToolSuccess = (toolName: string): void => {
    const name = toolName.trim()
    if (!name) return
    bumpAttempt(name)
    successfulCalls.set(name, successCount(name) + 1)
    pred.lastToolOk = true
    pred.lastToolCode = 'ok'
    const step = currentStep()
    // 图语义：当前 tool 节点一次成功即完成（含 required:false + unlimited write）
    if (step?.kind === 'tool' && step.toolName === name) {
      advanceFrom(cursor)
    }
  }

  const onToolFailure = (toolName: string, code?: string): void => {
    bumpAttempt(toolName)
    pred.lastToolOk = false
    pred.lastToolCode = typeof code === 'string' && code ? code : 'tool_failed'
    tryAdvanceAfterToolFailure(buildCurrentStage())
  }

  const onProseCommitted = (): void => {
    proseCommitted = true
    if (currentStep()?.kind === 'prose') {
      advanceFrom('prose')
    }
  }

  const consumeStageEnterInstruction = (): string | null => {
    const step = currentStep()
    if (!step || step.kind === 'start' || step.kind === 'end') return null
    if (
      step.kind === 'node' ||
      step.kind === 'branch' ||
      step.kind === 'fork' ||
      step.kind === 'join' ||
      step.kind === 'composite'
    ) {
      return null
    }
    if (announcedCursor === cursor) return null
    announcedCursor = cursor
    stepCounter += 1
    const stage = buildCurrentStage()
    const text = stage.instruction?.trim()
    return text || null
  }

  // stageIndex：用已宣布步数近似；composite 展开时委托子 runtime
  return {
    policy,
    stageIndex: () => {
      const child = childLive()
      if (child) return child.stageIndex()
      return Math.max(0, stepCounter - 1)
    },
    currentStage: () => childLive()?.currentStage() ?? buildCurrentStage(),
    proseCommitted: () => childLive()?.proseCommitted() ?? proseCommitted,
    offerToolDefinitions: () =>
      childLive()?.offerToolDefinitions() ?? offerToolDefinitions(),
    toolChoice: () => childLive()?.toolChoice() ?? toolChoice(),
    missingRequired: () =>
      childLive()?.missingRequired() ??
      missingRequiredInStage(buildCurrentStage()),
    missingPreProseRequired: () =>
      childLive()?.missingPreProseRequired() ?? [],
    missingPostProseRequired: () => {
      const child = childLive()
      if (child) return child.missingPostProseRequired()
      if (!proseCommitted) return []
      const step = currentStep()
      if (!step || step.kind !== 'tool') return []
      if (successCount(step.toolName) >= 1) return []
      return [step.toolName]
    },
    assertCallAllowed: (toolName) =>
      childLive()?.assertCallAllowed(toolName) ?? assertCallAllowed(toolName),
    onToolSuccess: (toolName) => {
      const child = childLive()
      if (child) {
        child.onToolSuccess(toolName)
        return
      }
      onToolSuccess(toolName)
    },
    onToolFailure: (toolName, code) => {
      const child = childLive()
      if (child) {
        child.onToolFailure(toolName, code)
        return
      }
      onToolFailure(toolName, code)
    },
    onProseCommitted: () => {
      const child = childLive()
      if (child) {
        child.onProseCommitted()
        return
      }
      onProseCommitted()
    },
    advanceIfReady: () => childLive()?.advanceIfReady() ?? false,
    successfulCallCount: (name) =>
      childLive()?.successfulCallCount(name) ?? successCount(name),
    consumeStageEnterInstruction: () =>
      childLive()?.consumeStageEnterInstruction() ??
      consumeStageEnterInstruction(),
    settlePending,
    settleFault: () =>
      settleFaultCode
        ? settleFaultCode
        : settleStuck
          ? 'graph_settle_stuck'
          : null,
    drainForkJoinResults: () => {
      const child = childLive()
      if (child) {
        const nested = child.drainForkJoinResults()
        if (nested) return nested
      }
      const r = pendingForkJoinResults
      pendingForkJoinResults = null
      return r
    },
    /** 父 loop 每步计 1；与 fork 子步共享预算 */
    noteParentStepConsumed: (n = 1) => {
      const add =
        typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 1
      stepsConsumed += add
      childLive()?.noteParentStepConsumed(add)
    },
    parentStepsRemaining: () =>
      Math.max(0, parentMaxStepsBudget - stepsConsumed),
    isSharedBudgetExhausted: () => {
      if (stepsConsumed < parentMaxStepsBudget) return false
      const child = childLive()
      if (child) return child.isSharedBudgetExhausted()
      const step = currentStep()
      return step?.kind !== 'end'
    },
  }
}

function clampPositiveInt(n: number, fallback: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback
  return Math.max(1, Math.floor(n))
}
