/**
 * Agent 设置 API：瘦身 settings + 独立 GraphDocument。
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import { ApiErrorCodes } from '../api-error-codes.js'
import { getCurrentUserId } from '../user-context.js'
import {
  AgentSettingsValidationError,
  getAgentSettingsPath,
  parseAgentSettingsDocument,
  readAgentSettingsDocument,
  writeAgentSettingsDocument,
} from '../agent/agent-settings-file.js'
import {
  getAgentGraphPath,
  parseAgentGraphDocument,
  readAgentGraphDocument,
  sanitizeAgentGraphNodes,
  writeAgentGraphDocument,
} from '../agent/agent-graph-file.js'
import { collectAgentNodeCatalog } from '../agent/agent-nodes-catalog.js'
import {
  catalogPhaseByTool,
  collectAgentToolCatalog,
} from '../agent/agent-tools-catalog.js'
import { compileAgentPipelinePolicyFromSteps } from '../agent/agent-settings-compile.js'
import { seedMinimalAgentGraph } from '../agent/agent-graph.js'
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

      /** 旧 settings 袋含 steps 等：G1 已忽略；仅提示，不双读 */
      let ignoredLegacyAgentSteps = false
      try {
        const settingsPath = getAgentSettingsPath(userId)
        if (existsSync(settingsPath)) {
          const raw = JSON.parse(await readFile(settingsPath, 'utf8')) as {
            steps?: unknown
          }
          if (Array.isArray(raw.steps) && raw.steps.length > 0) {
            ignoredLegacyAgentSteps = true
          }
        }
      } catch {
        /* ignore probe */
      }

      let graph: AgentGraphDocument
      let graphInvalid: string | undefined
      try {
        graph = await readAgentGraphDocument(userId, { phaseByTool })
      } catch (e) {
        if (e instanceof AgentSettingsValidationError) {
          graphInvalid = e.message
          // 坏盘不伪装成可写空图：出站/预览用种子，但 graph 仍带 templates=[] 且标注 invalid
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
            graphInvalidDetail: graphInvalid,
            ignoredLegacyAgentSteps,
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
      const usingMinimalSeed = safeNodes.length === 0
      const seed = seedMinimalAgentGraph()
      // 种子仅替换 effective*；落盘投影保留 templates / positions
      const graphOut: AgentGraphDocument = {
        ...graph,
        root: {
          nodes: usingMinimalSeed ? [] : safeNodes,
          edges: usingMinimalSeed ? [] : (graph.root.edges ?? []),
          ...(graph.root.positions
            ? { positions: graph.root.positions }
            : {}),
        },
      }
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
        usingDefaultPipeline: usingMinimalSeed,
        ignoredLegacyAgentSteps,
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
          nextGraphDoc = parseAgentGraphDocument(nextRaw, { phaseByTool })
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
            { phaseByTool },
          )
        }
      }

      // 先全部 parse 成功再写盘，避免 mode 已写、graph 失败半提交
      let settings = currentSettings
      if (nextSettingsDoc) {
        settings = await writeAgentSettingsDocument(nextSettingsDoc, userId)
      }
      let graph = currentGraph
      if (nextGraphDoc) {
        graph = await writeAgentGraphDocument(nextGraphDoc, userId, {
          phaseByTool,
        })
      }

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
