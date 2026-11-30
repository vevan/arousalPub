/**
 * 全局 Agent 设置 + GraphDocument（DOC/53 §17 G1）。
 * 设置与图分文件：agent-settings.json / agent-graph.json。
 */

import type { PipelineAdvanceWhen, PipelineToolChoice } from './agent-pipeline-policy.js'
import type { AgentMode } from './agent-mode.js'
import type { AgentToolPhase } from './agent-prose-phase.js'

export const AGENT_SETTINGS_SCHEMA_VERSION = 1 as const
export const AGENT_GRAPH_SCHEMA_VERSION = 1 as const

/** if/else 谓词（generic · DOC/53 §17.10） */
export type AgentBranchPredicate =
  | { type: 'prev_tool_ok'; ok: boolean }
  | { type: 'prev_tool_code'; equals: string }
  | { type: 'prev_node_ok'; ok: boolean }

/** 图节点（袋内元素；下标≠执行序 · DOC/53 §17.11） */
export type AgentPipelineStepConfig =
  | { kind: 'start' }
  | { kind: 'end' }
  | {
      kind: 'tool'
      toolName: string
      required?: boolean
      /** 有限次数；省略或 null = 用工具默认；'unlimited' = 不限制 */
      maxCalls?: number | 'unlimited' | null
      instruction?: string
      title?: string
      toolChoice?: PipelineToolChoice
      advanceWhen?: PipelineAdvanceWhen
    }
  | {
      kind: 'prose'
      instruction?: string
    }
  | {
      kind: 'branch'
      id: string
      title?: string
      predicate?: AgentBranchPredicate
    }
  | {
      /** 并行扇出（DOC/53 G6）；出边各跑独立子 agent loop */
      kind: 'fork'
      id: string
      title?: string
      /** 每臂独立 maxSteps；省略 = 运行时默认 */
      maxStepsPerArm?: number
    }
  | {
      /** 并行汇合；等全部前驱臂完成 */
      kind: 'join'
      id: string
      title?: string
      /** v1 仅 all */
      wait?: 'all'
    }
  | {
      /** 插件 manifest.nodeTypes · 本地 runNode，非 LLM tool */
      kind: 'node'
      id: string
      type: string
      pluginId: string
      title?: string
    }
  | {
      /** 引用可复用子图模板（DOC/53 G3）；执行时展开 */
      kind: 'composite'
      id: string
      templateId: string
      title?: string
    }

export type AgentFlowEdgeConfig = {
  id: string
  source: string
  target: string
  sourceHandle?: 'then' | 'else' | string | null
  targetHandle?: string | null
}

/** 画布节点坐标（键 = 节点 id）；自由布局 */
export type AgentFlowPositions = Record<string, { x: number; y: number }>

/**
 * 可复用子图（DOC/53 §17.3 / G3）。
 * v1：须含 start+end，禁止 prose / 嵌套 composite / fork·join。
 */
export type AgentGraphTemplate = {
  id: string
  title?: string
  nodes: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions?: AgentFlowPositions
}

/** 主图根（DOC/53 §17.2 root） */
export type AgentGraphRoot = {
  nodes: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions?: AgentFlowPositions
}

/**
 * 独立图文档 · data/{userId}/agent-graph.json（DOC/53 G1）。
 * 缺文件 = 空图 → 出站用最小种子。
 */
export type AgentGraphDocument = {
  schemaVersion: typeof AGENT_GRAPH_SCHEMA_VERSION
  root: AgentGraphRoot
  templates?: AgentGraphTemplate[]
  updatedAt?: string
}

/**
 * 全局 Agent 开关 · data/{userId}/agent-settings.json（G1 瘦身）。
 * 图字段不在此文件；旧盘上的 steps/edges 等一律忽略。
 */
export type AgentSettingsDocument = {
  schemaVersion: typeof AGENT_SETTINGS_SCHEMA_VERSION
  agentMode: AgentMode
  updatedAt?: string
}

/** 设置页工具目录条目（generic） */
export type AgentToolCatalogEntry = {
  name: string
  /** 模型用说明（技术向）；UI 应优先 uiDescriptionKey */
  description: string
  phase: AgentToolPhase
  maxCallsPerTurn: number
  source: 'core' | 'plugin'
  pluginId?: string
  uiTitleKey?: string
  uiDescriptionKey?: string
}

/** 插件 nodeTypes 目录（非 tools） */
export type AgentNodeCatalogEntry = {
  type: string
  pluginId: string
  title?: string
  titleKey?: string
  description: string
  descriptionKey?: string
  version: number
}

export function emptyAgentSettingsDocument(): AgentSettingsDocument {
  return {
    schemaVersion: AGENT_SETTINGS_SCHEMA_VERSION,
    agentMode: 'off',
  }
}

export function emptyAgentGraphDocument(): AgentGraphDocument {
  return {
    schemaVersion: AGENT_GRAPH_SCHEMA_VERSION,
    root: { nodes: [], edges: [] },
  }
}
