import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  AgentFlowEdgeConfig,
  AgentFlowPositions,
  AgentGraphDocument,
  AgentGraphTemplate,
  AgentMode,
  AgentNodeCatalogEntry,
  AgentPipelineStepConfig,
  AgentSettingsDocument,
  AgentSettingsGetResponse,
  AgentToolCatalogEntry,
} from '@/types/agent-settings'
import { apiFetch } from '@/utils/api-fetch'
import { translateApiError } from '@/utils/api-error-message'

export const useAgentSettingsStore = defineStore('agent-settings', () => {
  const loading = ref(false)
  const saving = ref(false)
  const errorText = ref('')
  const settings = ref<AgentSettingsDocument | null>(null)
  const graph = ref<AgentGraphDocument | null>(null)
  const tools = ref<AgentToolCatalogEntry[]>([])
  const nodes = ref<AgentNodeCatalogEntry[]>([])
  const usingDefaultPipeline = ref(true)
  const graphInvalid = ref(false)
  const graphInvalidDetail = ref('')
  const effectiveSteps = ref<AgentPipelineStepConfig[]>([])
  const effectiveEdges = ref<AgentFlowEdgeConfig[]>([])
  const effectivePositions = ref<AgentFlowPositions>({})

  /** 串行化全部写操作，避免 mode PUT 与图 PUT 交叉覆盖 */
  let writeChain: Promise<boolean> = Promise.resolve(true)
  /** 世代号：旧响应不得覆盖更新图 */
  let graphEpoch = 0

  function enqueueWrite(task: () => Promise<boolean>): Promise<boolean> {
    const next = writeChain.then(task, task)
    writeChain = next.then(
      () => true,
      () => true,
    )
    return next
  }

  function applyGetPayload(
    data: AgentSettingsGetResponse,
    opts?: { expectedEpoch?: number },
  ): void {
    if (
      opts?.expectedEpoch !== undefined &&
      opts.expectedEpoch !== graphEpoch
    ) {
      // 旧世代响应整包丢弃，避免 settings/mode 被回退
      return
    }
    settings.value = data.settings
    graph.value = data.graph
    tools.value = data.tools ?? []
    nodes.value = data.nodes ?? []
    usingDefaultPipeline.value = data.usingDefaultPipeline === true
    graphInvalid.value = data.graphInvalid === true
    graphInvalidDetail.value = data.graphInvalidDetail?.trim() ?? ''
    effectiveSteps.value = data.effectiveNodes ?? []
    effectiveEdges.value = data.effectiveEdges ?? data.graph?.root?.edges ?? []
    effectivePositions.value =
      data.effectivePositions ?? data.graph?.root?.positions ?? {}
  }

  async function load(): Promise<boolean> {
    // 与写路径同队列，避免保存中途 remount/load 用旧 GET 盖掉刚写入的图
    return enqueueWrite(async () => {
      loading.value = true
      const epochAtStart = graphEpoch
      try {
        const res = await apiFetch('/api/agent-settings')
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string }
          errorText.value = translateApiError(
            body.error ?? 'agent_settings_read_failed',
          )
          return false
        }
        const data = (await res.json()) as AgentSettingsGetResponse
        applyGetPayload(data, { expectedEpoch: epochAtStart })
        // 仅成功时清错误，避免排队在失败保存后的 load 抹掉 errorText
        errorText.value = ''
        return true
      } catch (e) {
        errorText.value = e instanceof Error ? e.message : String(e)
        return false
      } finally {
        loading.value = false
      }
    })
  }

  async function savePatch(patch: {
    agentMode?: AgentMode
    nodes?: AgentPipelineStepConfig[]
    edges?: AgentFlowEdgeConfig[]
    positions?: AgentFlowPositions
    templates?: AgentGraphTemplate[]
  }): Promise<boolean> {
    return enqueueWrite(async () => {
      saving.value = true
      errorText.value = ''
      const epoch = ++graphEpoch
      try {
        const res = await apiFetch('/api/agent-settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string
            detail?: string
          }
          errorText.value = translateApiError(
            body.detail ?? body.error ?? 'agent_settings_write_failed',
          )
          // 半提交/服务端回滚后仍与磁盘对齐
          const reloadFailed = await apiFetch('/api/agent-settings')
          if (reloadFailed.ok) {
            const fresh = (await reloadFailed.json()) as AgentSettingsGetResponse
            applyGetPayload(fresh, { expectedEpoch: epoch })
          }
          return false
        }
        const data = (await res.json()) as {
          settings: AgentSettingsDocument
          graph?: AgentGraphDocument
        }
        if (epoch === graphEpoch) {
          settings.value = data.settings
          if (data.graph) graph.value = data.graph
        }
        // 刷新目录与 effective*；世代不匹配时不会回退图
        const reload = await apiFetch('/api/agent-settings')
        if (reload.ok) {
          const fresh = (await reload.json()) as AgentSettingsGetResponse
          applyGetPayload(fresh, { expectedEpoch: epoch })
        }
        errorText.value = ''
        return true
      } catch (e) {
        errorText.value = e instanceof Error ? e.message : String(e)
        try {
          const reload = await apiFetch('/api/agent-settings')
          if (reload.ok) {
            const fresh = (await reload.json()) as AgentSettingsGetResponse
            applyGetPayload(fresh, { expectedEpoch: epoch })
          }
        } catch {
          /* keep errorText */
        }
        return false
      } finally {
        saving.value = false
      }
    })
  }

  async function setAgentMode(mode: AgentMode): Promise<boolean> {
    return savePatch({ agentMode: mode })
  }

  async function saveGraph(payload: {
    steps: AgentPipelineStepConfig[]
    edges?: AgentFlowEdgeConfig[]
    positions?: AgentFlowPositions
    templates?: AgentGraphTemplate[]
  }): Promise<boolean> {
    return savePatch({
      nodes: payload.steps,
      edges: payload.edges ?? [],
      ...(payload.positions !== undefined
        ? { positions: payload.positions }
        : {}),
      ...(payload.templates !== undefined
        ? { templates: payload.templates }
        : {}),
    })
  }

  return {
    loading,
    saving,
    errorText,
    settings,
    graph,
    tools,
    nodes,
    usingDefaultPipeline,
    graphInvalid,
    graphInvalidDetail,
    effectiveSteps,
    effectiveEdges,
    effectivePositions,
    load,
    savePatch,
    setAgentMode,
    saveGraph,
  }
})
