export type AgentMode = 'off' | 'on'

export type AgentPipelineToolChoice = 'auto' | 'required' | 'none'

export type AgentPipelineAdvanceWhen =
  | 'required_tools_done'
  | 'offer_exhausted'
  | 'prose_committed'
  | 'required_writes_done'

/** if/else 谓词（generic · DOC/53 §17.10） */
export type AgentBranchPredicate =
  | { type: 'prev_tool_ok'; ok: boolean }
  | { type: 'prev_tool_code'; equals: string }
  | { type: 'prev_node_ok'; ok: boolean }

export type AgentPipelineStepConfig =
  | { kind: 'start' }
  | { kind: 'end' }
  | {
      kind: 'tool'
      toolName: string
      required?: boolean
      maxCalls?: number | 'unlimited' | null
      instruction?: string
      title?: string
      toolChoice?: AgentPipelineToolChoice
      advanceWhen?: AgentPipelineAdvanceWhen
    }
  | {
      kind: 'prose'
      instruction?: string
    }
  | {
      kind: 'branch'
      /** 稳定 id，供边引用 */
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
      /** 插件 manifest.nodeTypes 注册的本地节点（非 LLM tool） */
      kind: 'node'
      id: string
      type: string
      pluginId: string
      title?: string
    }
  | {
      /** 引用可复用子图模板（DOC/53 G3） */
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

/** 画布节点坐标（键 = stepNodeId）；自由布局，不强制自上而下 */
export type AgentFlowPositions = Record<string, { x: number; y: number }>

/** 可复用子图（DOC/53 G3）；落盘字段为 nodes */
export type AgentGraphTemplate = {
  id: string
  title?: string
  nodes: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions?: AgentFlowPositions
}

export type AgentGraphRoot = {
  nodes: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions?: AgentFlowPositions
}

/** data/{userId}/agent-graph.json（DOC/53 G1） */
export type AgentGraphDocument = {
  schemaVersion: 1
  root: AgentGraphRoot
  templates?: AgentGraphTemplate[]
  updatedAt?: string
}

/** data/{userId}/agent-settings.json（G1 瘦身） */
export type AgentSettingsDocument = {
  schemaVersion: 1
  agentMode: AgentMode
  updatedAt?: string
}

export type AgentToolCatalogEntry = {
  name: string
  /** 模型用说明；UI 优先 uiDescriptionKey */
  description: string
  phase: 'read' | 'write'
  maxCallsPerTurn: number
  source: 'core' | 'plugin'
  pluginId?: string
  uiTitleKey?: string
  uiDescriptionKey?: string
}

/** 插件 nodeTypes 目录（DOC/53 §6.3 · 非 tools） */
export type AgentNodeCatalogEntry = {
  type: string
  pluginId: string
  title?: string
  titleKey?: string
  description: string
  descriptionKey?: string
  version: number
}

/** 调色板分区（DOC/53 §17.9） */
export type AgentPaletteGroup = 'system' | 'control' | 'plugin'

export type AgentSettingsGetResponse = {
  settings: AgentSettingsDocument
  graph: AgentGraphDocument
  tools: AgentToolCatalogEntry[]
  nodes?: AgentNodeCatalogEntry[]
  /** true = 磁盘无自定义图（空）；无效图仍算有落盘 */
  usingDefaultPipeline: boolean
  /** 落盘图语义无效：graph 仍是原文，effective* 用最小种子 */
  graphInvalid?: boolean
  graphInvalidDetail?: string
  effectiveNodes: AgentPipelineStepConfig[]
  effectiveEdges?: AgentFlowEdgeConfig[]
  effectivePositions?: AgentFlowPositions
}
