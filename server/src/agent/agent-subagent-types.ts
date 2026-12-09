/** 并行子 agent 臂结果契约（DOC/53 G6） */

import type {
  AgentFlowEdgeConfig,
  AgentPipelineStepConfig,
} from './agent-settings-types.js'
import type { AgentLoopStepTrace } from './types.js'

export const SUBAGENT_MAX_STEPS_PER_ARM_DEFAULT = 4

export type SubAgentArmSpec = {
  /** 短标签（如 `arm0`）；勿含 fork/entry 路径 */
  armId: string
  /** fork 出边目标，mini 图 start 挂到此节点 */
  entryId: string
  steps: AgentPipelineStepConfig[]
  /** 臂内边；指向外层 join 的边在执行时改挂到 mini end */
  edges: AgentFlowEdgeConfig[]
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
