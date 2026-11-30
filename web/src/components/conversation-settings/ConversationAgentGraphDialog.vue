<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AgentFlowCanvas from '@/components/settings/AgentFlowCanvas.vue'
import type {
  AgentFlowEdgeConfig,
  AgentFlowPositions,
  AgentPipelineStepConfig,
  AgentToolCatalogEntry,
} from '@/types/agent-settings'
import { apiFetch } from '@/utils/api-fetch'
import { seedMinimalAgentGraph } from '@/utils/agent-flow-graph'

const open = defineModel<boolean>('open', { required: true })

const props = defineProps<{
  graph: {
    root: {
      nodes: unknown[]
      edges: unknown[]
      positions?: Record<string, { x: number; y: number }>
    }
    templates?: unknown[]
  } | null
  saving?: boolean
}>()

const emit = defineEmits<{
  save: [
    payload: {
      root: {
        nodes: AgentPipelineStepConfig[]
        edges: AgentFlowEdgeConfig[]
        positions?: AgentFlowPositions
      }
      templates?: unknown[]
    },
  ]
}>()

const { t } = useI18n()
const localSteps = ref<AgentPipelineStepConfig[]>([])
const localEdges = ref<AgentFlowEdgeConfig[]>([])
const localPositions = ref<AgentFlowPositions>({})
const tools = ref<AgentToolCatalogEntry[]>([])
const loadError = ref('')

const phaseOf = (toolName: string) =>
  tools.value.find((x) => x.name === toolName)?.phase

function cloneGraphFromProps() {
  const g = props.graph
  if (!g?.root) {
    const seed = seedMinimalAgentGraph()
    localSteps.value = seed.nodes
    localEdges.value = seed.edges
    localPositions.value = seed.positions
    return
  }
  localSteps.value = JSON.parse(JSON.stringify(g.root.nodes ?? [])) as AgentPipelineStepConfig[]
  localEdges.value = JSON.parse(JSON.stringify(g.root.edges ?? [])) as AgentFlowEdgeConfig[]
  localPositions.value = JSON.parse(
    JSON.stringify(g.root.positions ?? {}),
  ) as AgentFlowPositions
}

async function loadTools() {
  loadError.value = ''
  try {
    const res = await apiFetch('/api/agent-settings')
    if (!res.ok) {
      loadError.value = t('chat.convSettings.saveFailed')
      return
    }
    const data = (await res.json()) as { tools?: AgentToolCatalogEntry[] }
    tools.value = data.tools ?? []
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e)
  }
}

watch(open, (v) => {
  if (v) {
    cloneGraphFromProps()
    void loadTools()
  }
})

function onUpdateGraph(payload: {
  steps: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions: AgentFlowPositions
}) {
  localSteps.value = payload.steps
  localEdges.value = payload.edges
  localPositions.value = payload.positions
}

const canSave = computed(() => localSteps.value.length > 0)

function onSave() {
  emit('save', {
    root: {
      nodes: localSteps.value,
      edges: localEdges.value,
      ...(Object.keys(localPositions.value).length
        ? { positions: localPositions.value }
        : {}),
    },
    ...(props.graph?.templates
      ? { templates: props.graph.templates }
      : {}),
  })
}
</script>

<template>
  <v-dialog
    v-model="open"
    max-width="960"
    scrollable
  >
    <v-card>
      <v-card-title class="text-subtitle-1">
        {{ $t('chat.convSettings.agentGraphEditTitle') }}
      </v-card-title>
      <v-card-text class="pt-0">
        <p class="text-caption text-medium-emphasis mb-2">
          {{ $t('chat.convSettings.agentGraphEditHint') }}
        </p>
        <p
          v-if="loadError"
          class="text-error text-caption mb-2"
        >
          {{ loadError }}
        </p>
        <div class="agent-graph-dialog__canvas">
          <AgentFlowCanvas
            :steps="localSteps"
            :edges="localEdges"
            :positions="localPositions"
            :phase-of="phaseOf"
            mode="edit"
            @update:graph="onUpdateGraph"
          />
        </div>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn
          variant="text"
          :disabled="saving"
          @click="open = false"
        >
          {{ $t('chat.convSettings.mediaCancel') }}
        </v-btn>
        <v-btn
          color="primary"
          :loading="saving"
          :disabled="!canSave"
          @click="onSave"
        >
          {{ $t('chat.convSettings.agentGraphSave') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.agent-graph-dialog__canvas {
  height: min(60vh, 520px);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
  overflow: hidden;
}
</style>
