/** 并行子 agent 臂结果契约（DOC/53 G6） */

import type { AgentLoopStepTrace } from './types.js'

export const SUBAGENT_MAX_STEPS_PER_ARM_DEFAULT = 4

export type SubAgentArmSpec = {
  armId: string
  steps: import('./agent-settings-types.js').AgentPipelineStepConfig[]
}

export type SubAgentArmToolSummary = {
  name: string
  ok: boolean
  contentPreview: string
}

export type SubAgentArmResult = {
  armId: string
  ok: boolean
  content: string
  stepsUsed: number
  errorCode?: string
  errorDetail?: string
  toolSummaries: SubAgentArmToolSummary[]
  /** 完整步轨迹（含 args/result），供 Agent 审计面板 */
  auditSteps: AgentLoopStepTrace[]
}
