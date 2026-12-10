/**
 * Agent 设置 PUT 双写：先图后 mode；mode 失败则回滚图，避免半提交。
 */

import type { AgentGraphDocument, AgentSettingsDocument } from './agent-settings-types.js'
import {
  writeAgentGraphDocument,
  type ParseAgentGraphOptions,
} from './agent-graph-file.js'
import { writeAgentSettingsDocument } from './agent-settings-file.js'

export type CommitAgentSettingsWritesResult = {
  settings: AgentSettingsDocument
  graph: AgentGraphDocument
}

/**
 * parse 已成功后的落盘顺序。`writeGraph` / `writeSettings` 可注入以便单测模拟 mode 失败。
 */
export async function commitAgentSettingsWrites(opts: {
  userId: string
  currentSettings: AgentSettingsDocument
  currentGraph: AgentGraphDocument
  nextGraph: AgentGraphDocument | null
  nextSettings: AgentSettingsDocument | null
  phaseByTool?: ParseAgentGraphOptions['phaseByTool']
  writeGraph?: typeof writeAgentGraphDocument
  writeSettings?: typeof writeAgentSettingsDocument
  onRollbackFailed?: (rollbackErr: unknown, modeErr: unknown) => void
}): Promise<CommitAgentSettingsWritesResult> {
  const writeGraph = opts.writeGraph ?? writeAgentGraphDocument
  const writeSettings = opts.writeSettings ?? writeAgentSettingsDocument
  let settings = opts.currentSettings
  let graph = opts.currentGraph
  const graphWritten = Boolean(opts.nextGraph)
  if (opts.nextGraph) {
    graph = await writeGraph(opts.nextGraph, opts.userId, {
      phaseByTool: opts.phaseByTool,
    })
  }
  if (opts.nextSettings) {
    try {
      settings = await writeSettings(opts.nextSettings, opts.userId)
    } catch (modeErr) {
      if (graphWritten) {
        try {
          graph = await writeGraph(opts.currentGraph, opts.userId, {
            phaseByTool: opts.phaseByTool,
            validateSemantics: false,
          })
        } catch (rollbackErr) {
          opts.onRollbackFailed?.(rollbackErr, modeErr)
          throw modeErr
        }
      }
      throw modeErr
    }
  }
  return { settings, graph }
}
