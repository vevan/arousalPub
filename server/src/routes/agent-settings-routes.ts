/**
 * Agent 设置 API：瘦身 settings + 独立 GraphDocument。
 */

import { existsSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import { ApiErrorCodes } from '../api-error-codes.js'
import { getCurrentUserId } from '../user-context.js'
import {
  AgentSettingsValidationError,
  parseAgentSettingsDocument,
  readAgentSettingsDocument,
} from '../agent/agent-settings-file.js'
import {
  getAgentGraphPath,
  parseAgentGraphDocument,
  readAgentGraphDocument,
  sanitizeAgentGraphNodes,
  validateAgentGraphDocument,
} from '../agent/agent-graph-file.js'
import { collectAgentNodeCatalog } from '../agent/agent-nodes-catalog.js'
import {
  catalogPhaseByTool,
  collectAgentToolCatalog,
} from '../agent/agent-tools-catalog.js'
import { compileAgentPipelinePolicyFromSteps } from '../agent/agent-settings-compile.js'
import { seedMinimalAgentGraph } from '../agent/agent-graph.js'
import { commitAgentSettingsWrites } from '../agent/agent-settings-commit.js'
import type { AgentGraphDocument } from '../agent/agent-settings-types.js'

export function registerAgentSettingsRoutes(app: FastifyInstance): void {
  app.get('/api/agent-tools', async (_request, reply) => {
    try {
      const userId = getCurrentUserId()
      const tools = await collectAgentToolCatalog(userId)
      return { tools }
    } catch (e) {
      app.log.error(e)
      return reply
        .status(500)
        .send({ error: ApiErrorCodes.agent_tools_catalog_failed })
    }
  })

  app.get('/api/agent-settings', async (_request, reply) => {
    try {
      const userId = getCurrentUserId()
      const settings = await readAgentSettingsDocument(userId)
      const tools = await collectAgentToolCatalog(userId)
      const nodesCatalog = await collectAgentNodeCatalog(userId)
      const phaseByTool = catalogPhaseByTool(tools)

      let graph: AgentGraphDocument
      let graphInvalidDetail: string | undefined
      try {
        // 宽松读：保留编辑中的无效图原文
        graph = await readAgentGraphDocument(userId, {
          phaseByTool,
          validateSemantics: false,
        })
      } catch (e) {
        if (e instanceof AgentSettingsValidationError) {
          // 结构损坏才空图；语义无效不会进这里
          const seed = seedMinimalAgentGraph()
          return {
            settings,
            graph: {
              schemaVersion: 1 as const,
              root: { nodes: [], edges: [] as [] },
            },
            tools,
            nodes: nodesCatalog,
            usingDefaultPipeline: true,
            graphInvalid: true,
            graphInvalidDetail: e.message,
            effectiveNodes: seed.nodes,
            effectiveEdges: seed.edges,
            effectivePositions: seed.positions,
            policyPreview: compileAgentPipelinePolicyFromSteps(
              seed.nodes,
              tools.map((t) => ({
                name: t.name,
                phase: t.phase,
                maxCallsPerTurn: t.maxCallsPerTurn,
              })),
              seed.edges,
            ),
          }
        }
        throw e
      }

      const safeNodes = sanitizeAgentGraphNodes(
        graph.root.nodes,
        phaseByTool,
        graph.root.edges,
      )
      const storedEmpty =
        graph.root.nodes.length === 0 && !(graph.templates?.length)
      const semanticsInvalid =
        graph.root.nodes.length > 0 && safeNodes.length === 0
      if (semanticsInvalid) {
        try {
          validateAgentGraphDocument(
            graph.root.nodes,
            phaseByTool,
            graph.root.edges,
            graph.templates,
          )
        } catch (e) {
          graphInvalidDetail =
            e instanceof AgentSettingsValidationError ? e.message : 'graph_invalid'
        }
        if (!graphInvalidDetail) graphInvalidDetail = 'graph_invalid'
      }
      const usingMinimalSeed = storedEmpty || semanticsInvalid
      const seed = seedMinimalAgentGraph()
      // graph 始终回传磁盘原文（含无效拓扑），避免编辑器被种子覆盖丢数据
      const graphOut: AgentGraphDocument = graph
      const effectiveNodes = usingMinimalSeed ? seed.nodes : safeNodes
      const effectiveEdges = usingMinimalSeed
        ? seed.edges
        : (graph.root.edges ?? [])
      const effectivePositions = usingMinimalSeed
        ? seed.positions
        : graph.root.positions
      const policy = compileAgentPipelinePolicyFromSteps(
        effectiveNodes,
        tools.map((t) => ({
          name: t.name,
          phase: t.phase,
          maxCallsPerTurn: t.maxCallsPerTurn,
        })),
        effectiveEdges,
      )
      return {
        settings,
        graph: graphOut,
        tools,
        nodes: nodesCatalog,
        usingDefaultPipeline: storedEmpty,
        ...(graphInvalidDetail
          ? { graphInvalid: true, graphInvalidDetail }
          : {}),
        effectiveNodes,
        effectiveEdges,
        effectivePositions,
        policyPreview: policy,
      }
    } catch (e) {
      app.log.error(e)
      return reply
        .status(500)
        .send({ error: ApiErrorCodes.agent_settings_read_failed })
    }
  })

  app.put<{
    Body: {
      agentMode?: unknown
      /** GraphDocument 局部：nodes/edges/positions/templates */
      nodes?: unknown
      edges?: unknown
      positions?: unknown
      templates?: unknown
      graph?: unknown
    }
  }>('/api/agent-settings', async (request, reply) => {
    try {
      const userId = getCurrentUserId()
      const tools = await collectAgentToolCatalog(userId)
      const phaseByTool = catalogPhaseByTool(tools)
      const currentSettings = await readAgentSettingsDocument(userId)
      let currentGraph: AgentGraphDocument
      try {
        currentGraph = await readAgentGraphDocument(userId, { phaseByTool })
      } catch (e) {
        if (e instanceof AgentSettingsValidationError) {
          // 坏盘时允许用 PUT 整体覆写；局部 patch 缺基准则失败
          currentGraph = {
            schemaVersion: 1,
            root: { nodes: [], edges: [] },
          }
        } else {
          throw e
        }
      }
      const body = request.body ?? {}

      const graphTouched =
        body.graph !== undefined ||
        body.nodes !== undefined ||
        body.edges !== undefined ||
        body.positions !== undefined ||
        body.templates !== undefined

      let nextSettingsDoc =
        body.agentMode !== undefined
          ? parseAgentSettingsDocument({
              schemaVersion: 1,
              agentMode: body.agentMode,
            })
          : null

      let nextGraphDoc: AgentGraphDocument | null = null
      if (graphTouched) {
        if (body.graph !== undefined) {
          if (!body.graph || typeof body.graph !== 'object' || Array.isArray(body.graph)) {
            return reply.status(400).send({
              error: ApiErrorCodes.agent_settings_validation_failed,
              detail: 'graph_invalid',
            })
          }
          const nextRaw = {
            ...(body.graph as Record<string, unknown>),
          }
          if (nextRaw.schemaVersion === undefined) {
            nextRaw.schemaVersion = 1
          }
          nextGraphDoc = parseAgentGraphDocument(nextRaw, {
            phaseByTool,
            validateSemantics: false,
          })
        } else {
          // 坏盘且未提供完整 graph：局部 nodes/edges 不允许静默相对空基准
          if (
            currentGraph.root.nodes.length === 0 &&
            body.nodes === undefined &&
            existsSync(getAgentGraphPath(userId))
          ) {
            return reply.status(400).send({
              error: ApiErrorCodes.agent_settings_validation_failed,
              detail: 'agent_graph_corrupt_full_replace_required',
            })
          }
          nextGraphDoc = parseAgentGraphDocument(
            {
              schemaVersion: 1,
              root: {
                nodes:
                  body.nodes !== undefined
                    ? body.nodes
                    : currentGraph.root.nodes,
                edges:
                  body.edges !== undefined
                    ? body.edges
                    : currentGraph.root.edges,
                ...(body.positions !== undefined
                  ? { positions: body.positions }
                  : currentGraph.root.positions
                    ? { positions: currentGraph.root.positions }
                    : {}),
              },
              ...(body.templates !== undefined
                ? { templates: body.templates }
                : currentGraph.templates
                  ? { templates: currentGraph.templates }
                  : {}),
            },
            { phaseByTool, validateSemantics: false },
          )
        }
      }

      // parse 已在上方全部成功。双写时先图后 mode；mode 失败则尽量回滚图，避免半提交。
      const { settings, graph } = await commitAgentSettingsWrites({
        userId,
        currentSettings,
        currentGraph,
        nextGraph: nextGraphDoc,
        nextSettings: nextSettingsDoc,
        phaseByTool,
        onRollbackFailed: (rollbackErr, modeErr) => {
          app.log.error(
            { err: rollbackErr, cause: modeErr },
            'agent-settings: mode write failed and graph rollback failed',
          )
        },
      })

      return { settings, graph }
    } catch (e) {
      if (e instanceof AgentSettingsValidationError) {
        return reply.status(400).send({
          error: ApiErrorCodes.agent_settings_validation_failed,
          detail: e.message,
        })
      }
      app.log.error(e)
      return reply
        .status(500)
        .send({ error: ApiErrorCodes.agent_settings_write_failed })
    }
  })
}
