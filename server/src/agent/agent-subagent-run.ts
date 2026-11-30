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
 * 单臂：合成 start→臂节点→end 小图 + 独立 agent loop。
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
  if (armSteps.length === 0) {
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

  const miniSteps: AgentPipelineStepConfig[] = [
    { kind: 'start' },
    ...armSteps,
    { kind: 'end' },
  ]
  const miniEdges = []
  const ids = miniSteps.map((s) => agentStepNodeId(s))
  for (let i = 0; i < ids.length - 1; i++) {
    miniEdges.push({
      id: `e-arm-${i}`,
      source: ids[i]!,
      target: ids[i + 1]!,
    })
  }

  const runtime = createAgentGraphRuntime({
    steps: miniSteps,
    edges: miniEdges,
    toolDefinitions: opts.toolDefinitions,
    toolMeta: opts.toolMeta,
    runNode: opts.runNode,
  })

  await runtime.settlePending()
  const settleFault0 = runtime.settleFault?.()
  if (settleFault0) {
    return {
      armId,
      ok: false,
      content: '',
      stepsUsed: 0,
      errorCode: 'graph_settle_stuck',
      errorDetail: settleFault0,
      toolSummaries: [],
      auditSteps: [],
    }
  }

  // 纯 node 臂：settle 后可能已到 end，无需再调模型
  if (runtime.currentStage().id === 'end') {
    return {
      armId,
      ok: true,
      content: '',
      stepsUsed: 0,
      toolSummaries: [],
      auditSteps: [],
    }
  }

  const messages = cloneMessages(opts.baseMessages)
  messages.push({
    role: 'user',
    content:
      `[Sub-agent arm ${armId}] Complete this arm only. ` +
      'Call ONLY tools currently offered by the host. ' +
      'When the pipeline reaches Done, stop—do not invent sibling-arm tools.',
  })

  const maxSteps = clampAgentMaxSteps(opts.maxSteps)
  let stepsUsed = 0

  const result = await runAgentLoop({
    messages,
    tools: opts.toolDefinitions,
    maxSteps,
    signal: opts.signal,
    complete: opts.complete,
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
          await runtime.settlePending()
          return out
        }
      : undefined,
    resolveTools: () => runtime.offerToolDefinitions(),
    resolveToolChoice: () => runtime.toolChoice(),
    settlePending: async () => {
      await runtime.settlePending()
    },
    pipelineFault: () => runtime.settleFault?.() ?? null,
    missingStageRequired: () => runtime.missingRequired(),
    isPipelineComplete: () =>
      runtime.currentStage().id === 'end' && !runtime.settleFault?.(),
    prepareStepMessages: ({ messages: msgs }) => {
      const fault = runtime.settleFault?.()
      if (fault) {
        msgs.push({
          role: 'user',
          content: `[Pipeline fault] ${fault}. Do not call tools; wait for the host.`,
        })
        return
      }
      const instruction = runtime.consumeStageEnterInstruction()
      if (!instruction) return
      msgs.push({ role: 'user', content: instruction })
    },
    onProgress: (ev) => {
      if (ev.type === 'step_start') stepsUsed = Math.max(stepsUsed, ev.stepIndex + 1)
      if (ev.type === 'prose_committed') runtime.onProseCommitted()
      opts.onProgress?.({ ...ev, armId })
    },
  })

  const toolSummaries: SubAgentArmToolSummary[] = []
  const auditSteps: import('./types.js').AgentLoopStepTrace[] = result.steps.map(
    (s) => ({
      ...s,
      armId,
      tools: s.tools?.map((t) => ({ ...t })),
    }),
  )
  for (const step of auditSteps) {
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

  if (!result.ok) {
    return {
      armId,
      ok: false,
      content: result.content,
      stepsUsed: Math.max(stepsUsed, result.steps.length),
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
    stepsUsed: Math.max(stepsUsed, result.steps.length),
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

/** 汇合后注入父 messages 的摘要（opaque arm id，无产品特化） */
export function formatForkJoinArmResultsUserMessage(
  results: SubAgentArmResult[],
): string {
  const lines = [
    '[Fork/join] Parallel sub-agent arms finished. Use these results; do not re-call arm tools unless the host offers them again.',
  ]
  for (const r of results) {
    lines.push(`--- arm ${r.armId} ---`)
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
