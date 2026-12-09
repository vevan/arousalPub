/**
 * 并行臂子 agent loop（DOC/53 G6）：独立 runAgentLoop，计入父配额。
 * 不走完整 runChatAgentLoop（不重读 settings / 不再开父图）。
 */

import { createAgentGraphRuntime, type GraphRunNodeFn } from './agent-graph-runtime.js'
import type { CompileToolMeta } from './agent-settings-compile.js'
import type { AgentPipelineStepConfig } from './agent-settings-types.js'
import {
  runAgentLoop,
  type AgentLoopCompleteFn,
  type AgentLoopProgressEvent,
} from './agent-loop.js'
import { clampAgentMaxSteps } from './types.js'
import type { AgentMessage, AgentToolDefinition } from './types.js'
import { agentStepNodeId } from './agent-graph.js'
import {
  SUBAGENT_MAX_STEPS_PER_ARM_DEFAULT,
  type SubAgentArmResult,
  type SubAgentArmSpec,
  type SubAgentArmToolSummary,
} from './agent-subagent-types.js'

export {
  SUBAGENT_MAX_STEPS_PER_ARM_DEFAULT,
  type SubAgentArmResult,
  type SubAgentArmSpec,
  type SubAgentArmToolSummary,
} from './agent-subagent-types.js'

function preview(text: string, max = 400): string {
  const s = text.trim()
  if (s.length <= max) return s
  return `${s.slice(0, max)}…`
}

function cloneMessages(messages: AgentMessage[]): AgentMessage[] {
  return messages.map((m) => ({ ...m }))
}

/**
 * 单臂：合成 start→臂子图→end 小图（保留臂内边）+ 独立 agent loop。
 * 指向外层 join 的边改挂到 end；嵌套 fork 递归 runSubAgentArmsParallel。
 */
export async function runSubAgentArm(opts: {
  arm: SubAgentArmSpec
  toolDefinitions: AgentToolDefinition[]
  toolMeta: CompileToolMeta[]
  maxSteps: number
  signal?: AbortSignal
  complete: AgentLoopCompleteFn
  executeTool?: (
    name: string,
    argsJson: string,
    signal: AbortSignal | undefined,
  ) => Promise<
    { ok: true; content: string } | { ok: false; code: string; detail?: string }
  >
  runNode: GraphRunNodeFn
  baseMessages: AgentMessage[]
  onProgress?: (ev: AgentLoopProgressEvent & { armId: string }) => void
}): Promise<SubAgentArmResult> {
  const armId = opts.arm.armId
  const armSteps = opts.arm.steps
  const entryId = opts.arm.entryId.trim()
  if (armSteps.length === 0 || !entryId) {
    return {
      armId,
      ok: false,
      content: '',
      stepsUsed: 0,
      errorCode: 'fork_arm_empty',
      toolSummaries: [],
      auditSteps: [],
    }
  }

  const armIds = new Set(armSteps.map((s) => agentStepNodeId(s)))
  if (!armIds.has(entryId)) {
    return {
      armId,
      ok: false,
      content: '',
      stepsUsed: 0,
      errorCode: 'fork_arm_invalid',
      errorDetail: 'entry_not_in_arm',
      toolSummaries: [],
      auditSteps: [],
    }
  }

  const miniSteps: AgentPipelineStepConfig[] = [
    { kind: 'start' },
    ...armSteps,
    { kind: 'end' },
  ]
  const miniEdges: {
    id: string
    source: string
    target: string
    sourceHandle?: string | null
    targetHandle?: string | null
  }[] = [
    {
      id: `e-arm-start-${armId}`,
      source: 'start',
      target: entryId,
    },
  ]
  for (const e of opts.arm.edges) {
    const target = armIds.has(e.target) ? e.target : 'end'
    miniEdges.push({
      id: e.id,
      source: e.source,
      target,
      sourceHandle: e.sourceHandle,
      targetHandle: e.targetHandle,
    })
  }

  const maxSteps = clampAgentMaxSteps(opts.maxSteps)
  const nestedToolSummaries: SubAgentArmToolSummary[] = []
  const nestedAuditSteps: import('./types.js').AgentLoopStepTrace[] = []
  let nestedStepsUsed = 0
  const pendingJoinMessages: string[] = []

  const absorbNestedForkResults = (
    results: SubAgentArmResult[],
  ): void => {
    for (const r of results) {
      nestedStepsUsed += r.stepsUsed
      for (const s of r.auditSteps) {
        nestedAuditSteps.push({
          ...s,
          // 前缀保留更深作用域（arm0/arm1），勿打扁成仅一层
          armId: `${armId}/${s.armId ?? r.armId}`,
          tools: s.tools?.map((t) => ({ ...t })),
        })
      }
      for (const t of r.toolSummaries) {
        nestedToolSummaries.push(t)
      }
    }
  }

  const drainNestedForks = (): void => {
    const forkResults = runtime.drainForkJoinResults()
    if (!forkResults?.length) return
    absorbNestedForkResults(forkResults)
    if (!runtime.settleFault?.()) {
      pendingJoinMessages.push(
        formatForkJoinArmResultsUserMessage(
          forkResults.map((r) => ({
            ...r,
            armId: `${armId}/${r.armId}`,
          })),
        ),
      )
    }
  }

  const flushJoinMessages = (msgs: AgentMessage[]): void => {
    while (pendingJoinMessages.length) {
      const content = pendingJoinMessages.shift()!
      msgs.push({ role: 'user', content })
    }
  }

  const nestedOnProgress = opts.onProgress
    ? (ev: AgentLoopProgressEvent & { armId: string }) => {
        opts.onProgress!({ ...ev, armId: `${armId}/${ev.armId}` })
      }
    : undefined

  /** 臂内消息活引用：嵌套 fork 须看到本臂已跑出的 tool 结果 */
  const liveMessagesRef: { current: AgentMessage[] } = {
    current: cloneMessages(opts.baseMessages),
  }

  let runtime!: ReturnType<typeof createAgentGraphRuntime>
  runtime = createAgentGraphRuntime({
    steps: miniSteps,
    edges: miniEdges,
    toolDefinitions: opts.toolDefinitions,
    toolMeta: opts.toolMeta,
    runNode: opts.runNode,
    parentMaxSteps: maxSteps,
    runParallelArms: async (spec) =>
      runSubAgentArmsParallel({
        arms: spec.arms,
        maxStepsPerArm: spec.maxStepsPerArm,
        parentStepsRemaining: runtime.parentStepsRemaining(),
        signal: opts.signal,
        toolDefinitions: opts.toolDefinitions,
        toolMeta: opts.toolMeta,
        complete: opts.complete,
        executeTool: opts.executeTool,
        runNode: opts.runNode,
        baseMessages: liveMessagesRef.current,
        onProgress: nestedOnProgress,
      }),
  })

  await runtime.settlePending()
  drainNestedForks()
  const settleFault0 = runtime.settleFault?.()
  if (settleFault0) {
    return {
      armId,
      ok: false,
      content: '',
      stepsUsed: nestedStepsUsed,
      errorCode: 'graph_settle_stuck',
      errorDetail: settleFault0,
      toolSummaries: nestedToolSummaries,
      auditSteps: nestedAuditSteps,
    }
  }

  // 纯 node / branch→end / 嵌套 fork 已跑完：settle 后可能已到 end
  if (runtime.currentStage().id === 'end') {
    return {
      armId,
      ok: true,
      content: '',
      stepsUsed: nestedStepsUsed,
      toolSummaries: nestedToolSummaries,
      auditSteps: nestedAuditSteps,
    }
  }

  if (runtime.isSharedBudgetExhausted()) {
    return {
      armId,
      ok: false,
      content: '',
      stepsUsed: nestedStepsUsed,
      errorCode: 'fork_quota_exhausted',
      errorDetail: 'nested_fork_exhausted_arm_budget',
      toolSummaries: nestedToolSummaries,
      auditSteps: nestedAuditSteps,
    }
  }

  const messages = cloneMessages(liveMessagesRef.current)
  messages.push({
    role: 'user',
    content:
      `[Sub-agent ${armId}] Complete this arm only. ` +
      'Call ONLY tools currently offered by the host. ' +
      'When the pipeline reaches Done, stop—do not invent sibling-arm tools.',
  })
  flushJoinMessages(messages)
  liveMessagesRef.current = messages

  let stepsUsed = 0
  const loopMaxSteps = clampAgentMaxSteps(
    Math.max(1, runtime.parentStepsRemaining()),
  )

  const result = await runAgentLoop({
    messages,
    tools: opts.toolDefinitions,
    maxSteps: loopMaxSteps,
    signal: opts.signal,
    complete: opts.complete,
    isBudgetExhausted: () => runtime.isSharedBudgetExhausted(),
    executeTool: opts.executeTool
      ? async (name, argsJson, signal) => {
          const gate = runtime.assertCallAllowed(name)
          if (!gate.ok) {
            return {
              ok: false as const,
              code: gate.code,
              detail: gate.detail,
            }
          }
          const out = await opts.executeTool!(name, argsJson, signal)
          if (out.ok) runtime.onToolSuccess(name)
          else runtime.onToolFailure(name, out.code)
          // settle 由 agent-loop 在 tool result 入列后调用
          return out
        }
      : undefined,
    resolveTools: () => runtime.offerToolDefinitions(),
    resolveToolChoice: () => runtime.toolChoice(),
    settlePending: async () => {
      await runtime.settlePending()
      drainNestedForks()
      flushJoinMessages(liveMessagesRef.current)
    },
    pipelineFault: () => runtime.settleFault?.() ?? null,
    missingStageRequired: () => runtime.missingRequired(),
    isPipelineComplete: () =>
      runtime.currentStage().id === 'end' && !runtime.settleFault?.(),
    prepareStepMessages: ({ messages: msgs }) => {
      // 绑到 loop 工作副本（runAgentLoop 会 clone 入参）
      liveMessagesRef.current = msgs
      const fault = runtime.settleFault?.()
      if (fault) {
        msgs.push({
          role: 'user',
          content: `[Pipeline fault] ${fault}. Do not call tools; wait for the host.`,
        })
        return
      }
      flushJoinMessages(msgs)
      const instruction = runtime.consumeStageEnterInstruction()
      if (!instruction) return
      msgs.push({ role: 'user', content: instruction })
    },
    onProgress: (ev) => {
      if (ev.type === 'step_start') {
        stepsUsed = Math.max(stepsUsed, ev.stepIndex + 1)
        runtime.noteParentStepConsumed(1)
      }
      if (ev.type === 'prose_committed') runtime.onProseCommitted()
      opts.onProgress?.({ ...ev, armId })
    },
  })

  const toolSummaries: SubAgentArmToolSummary[] = [...nestedToolSummaries]
  const auditSteps: import('./types.js').AgentLoopStepTrace[] = [
    ...nestedAuditSteps,
    ...result.steps.map((s) => ({
      ...s,
      armId,
      tools: s.tools?.map((t) => ({ ...t })),
    })),
  ]
  for (const step of result.steps) {
    for (const t of step.tools ?? []) {
      const name = t.name?.trim()
      if (!name) continue
      toolSummaries.push({
        name,
        ok: t.ok === true,
        contentPreview: preview(typeof t.result === 'string' ? t.result : ''),
      })
    }
  }

  const totalSteps = nestedStepsUsed + Math.max(stepsUsed, result.steps.length)

  if (!result.ok) {
    return {
      armId,
      ok: false,
      content: result.content,
      stepsUsed: totalSteps,
      errorCode: result.errorCode ?? result.stopReason,
      errorDetail: result.errorDetail,
      toolSummaries,
      auditSteps,
    }
  }

  return {
    armId,
    ok: true,
    content: result.content,
    stepsUsed: totalSteps,
    toolSummaries,
    auditSteps,
  }
}

/**
 * 并行跑多臂；任一失败 abort 其余（fail-fast）。
 */
export async function runSubAgentArmsParallel(opts: {
  arms: SubAgentArmSpec[]
  maxStepsPerArm: number
  parentStepsRemaining: number
  signal?: AbortSignal
  toolDefinitions: AgentToolDefinition[]
  toolMeta: CompileToolMeta[]
  complete: AgentLoopCompleteFn
  executeTool?: SubAgentArmRunExecuteTool
  runNode: GraphRunNodeFn
  baseMessages: AgentMessage[]
  onProgress?: (ev: AgentLoopProgressEvent & { armId: string }) => void
}): Promise<
  | { ok: true; results: SubAgentArmResult[]; stepsUsedTotal: number }
  | {
      ok: false
      code: string
      detail?: string
      results: SubAgentArmResult[]
      stepsUsedTotal?: number
    }
> {
  const n = opts.arms.length
  if (n < 2) {
    return { ok: false, code: 'fork_too_few_outs', results: [] }
  }
  let armBudget = clampAgentMaxSteps(
    opts.maxStepsPerArm > 0
      ? opts.maxStepsPerArm
      : SUBAGENT_MAX_STEPS_PER_ARM_DEFAULT,
  )
  if (opts.parentStepsRemaining < n) {
    return {
      ok: false,
      code: 'fork_quota_exhausted',
      detail: `parentStepsRemaining=${opts.parentStepsRemaining} arms=${n}`,
      results: [],
    }
  }
  if (armBudget * n > opts.parentStepsRemaining) {
    armBudget = Math.max(1, Math.floor(opts.parentStepsRemaining / n))
  }

  const group = new AbortController()
  const onParentAbort = () => group.abort()
  if (opts.signal) {
    if (opts.signal.aborted) group.abort()
    else opts.signal.addEventListener('abort', onParentAbort, { once: true })
  }

  const results: SubAgentArmResult[] = new Array(n)
  try {
    await Promise.all(
      opts.arms.map(async (arm, i) => {
        const armCtl = new AbortController()
        const onGroupAbort = () => armCtl.abort()
        group.signal.addEventListener('abort', onGroupAbort, { once: true })
        try {
          const r = await runSubAgentArm({
            arm,
            toolDefinitions: opts.toolDefinitions,
            toolMeta: opts.toolMeta,
            maxSteps: armBudget,
            signal: armCtl.signal,
            complete: opts.complete,
            executeTool: opts.executeTool,
            runNode: opts.runNode,
            baseMessages: opts.baseMessages,
            onProgress: opts.onProgress,
          })
          results[i] = r
          if (!r.ok) {
            group.abort()
          }
        } finally {
          group.signal.removeEventListener('abort', onGroupAbort)
        }
      }),
    )
  } finally {
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onParentAbort)
    }
  }

  const filled = results.map(
    (r, i) =>
      r ??
      ({
        armId: opts.arms[i]!.armId,
        ok: false,
        content: '',
        stepsUsed: 0,
        errorCode: 'cancelled',
        toolSummaries: [],
        auditSteps: [],
      } satisfies SubAgentArmResult),
  )
  const stepsUsedTotal = filled.reduce((a, r) => a + r.stepsUsed, 0)
  const failed = filled.find((r) => !r.ok)
  if (failed) {
    return {
      ok: false,
      code: failed.errorCode ?? 'fork_arm_failed',
      detail: failed.errorDetail ?? failed.armId,
      results: filled,
      stepsUsedTotal,
    }
  }
  return { ok: true, results: filled, stepsUsedTotal }
}

export type SubAgentArmRunExecuteTool = (
  name: string,
  argsJson: string,
  signal: AbortSignal | undefined,
) => Promise<
  { ok: true; content: string } | { ok: false; code: string; detail?: string }
>

/** 汇合后注入父 messages 的摘要（短 opaque arm id，无产品特化） */
export function formatForkJoinArmResultsUserMessage(
  results: SubAgentArmResult[],
): string {
  const lines = [
    '[Fork/join] Parallel sub-agent arms finished. Use these results; do not re-call arm tools unless the host offers them again.',
  ]
  for (const r of results) {
    lines.push(`--- ${r.armId} ---`)
    if (r.toolSummaries.length === 0) {
      lines.push('(no tool results)')
    } else {
      for (const t of r.toolSummaries) {
        lines.push(
          `tool ${t.name} ok=${t.ok}: ${t.contentPreview || '(empty)'}`,
        )
      }
    }
    if (r.content.trim()) {
      lines.push(`content: ${preview(r.content, 600)}`)
    }
  }
  return lines.join('\n')
}
