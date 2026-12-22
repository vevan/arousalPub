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
import {
  seedMinimalAgentGraph,
  stepNodeId,
  validateMainPathLocal,
} from '@/utils/agent-flow-graph'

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
  /** 父级保存失败时的已翻译文案；显示在本对话框内 */
  saveError?: string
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
  'update:saveError': [value: string]
}>()

const { t, te } = useI18n()
const localSteps = ref<AgentPipelineStepConfig[]>([])
const localEdges = ref<AgentFlowEdgeConfig[]>([])
const localPositions = ref<AgentFlowPositions>({})
/** 打开时快照；勿在保存时读实时 props.graph（父级 deep watch 可能刷掉 templates） */
const localTemplates = ref<unknown[] | undefined>(undefined)
const tools = ref<AgentToolCatalogEntry[]>([])
const loadError = ref('')
const localError = ref('')
const editOpen = ref(false)
const editIndex = ref<number | null>(null)
const editDraft = ref<AgentPipelineStepConfig | null>(null)
const editUnlimited = ref(false)
const editError = ref('')

const phaseOf = (toolName: string) =>
  tools.value.find((x) => x.name === toolName)?.phase

function cloneStep(step: AgentPipelineStepConfig): AgentPipelineStepConfig {
  return JSON.parse(JSON.stringify(step)) as AgentPipelineStepConfig
}

function cloneGraphFromProps() {
  const g = props.graph
  if (!g?.root) {
    const seed = seedMinimalAgentGraph()
    localSteps.value = seed.nodes
    localEdges.value = seed.edges
    localPositions.value = seed.positions
    localTemplates.value = undefined
    return
  }
  localSteps.value = JSON.parse(JSON.stringify(g.root.nodes ?? [])) as AgentPipelineStepConfig[]
  localEdges.value = JSON.parse(JSON.stringify(g.root.edges ?? [])) as AgentFlowEdgeConfig[]
  localPositions.value = JSON.parse(
    JSON.stringify(g.root.positions ?? {}),
  ) as AgentFlowPositions
  localTemplates.value = Array.isArray(g.templates)
    ? (JSON.parse(JSON.stringify(g.templates)) as unknown[])
    : undefined
}

async function loadTools() {
  loadError.value = ''
  try {
    const res = await apiFetch('/api/agent-settings')
    if (!res.ok) {
      loadError.value = t('chat.convSettings.agentGraphLoadToolsFailed')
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
    localError.value = ''
    emit('update:saveError', '')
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
  localError.value = ''
}

function templateIdOf(tpl: unknown): string {
  if (!tpl || typeof tpl !== 'object') return ''
  const id = (tpl as { id?: unknown }).id
  return typeof id === 'string' ? id.trim() : ''
}

const templateItems = computed(() => {
  const items: { title: string; value: string }[] = []
  for (const tpl of localTemplates.value ?? []) {
    const id = templateIdOf(tpl)
    if (!id) continue
    const title =
      tpl && typeof tpl === 'object' ? (tpl as { title?: unknown }).title : undefined
    items.push({
      title: typeof title === 'string' && title.trim() ? title.trim() : id,
      value: id,
    })
  }
  return items
})

function openEdit(index: number) {
  const s = localSteps.value[index]
  if (!s || s.kind === 'start' || s.kind === 'end') return
  editIndex.value = index
  editDraft.value = cloneStep(s)
  editUnlimited.value = s.kind === 'tool' && s.maxCalls === 'unlimited'
  editError.value = ''
  editOpen.value = true
}

function saveEdit() {
  if (editIndex.value == null || !editDraft.value) return
  const draft = cloneStep(editDraft.value)
  if (draft.kind === 'tool') {
    if (editUnlimited.value) {
      draft.maxCalls = 'unlimited'
    } else if (
      typeof draft.maxCalls === 'number' &&
      (!Number.isFinite(draft.maxCalls) || draft.maxCalls < 1)
    ) {
      editError.value = t('settings.agent.errMaxCalls')
      return
    } else if (typeof draft.maxCalls === 'number' && draft.maxCalls > 32) {
      draft.maxCalls = 32
    }
  }
  if (draft.kind === 'branch' && draft.predicate?.type === 'prev_tool_code') {
    if (!draft.predicate.equals?.trim()) {
      editError.value = t('settings.agent.errBranchCode')
      return
    }
  }
  if (draft.kind === 'composite') {
    const tid = draft.templateId.trim()
    const known = (localTemplates.value ?? []).some(
      (tpl) => templateIdOf(tpl) === tid,
    )
    if (!tid || !known) {
      editError.value = t('settings.agent.errUnknownTemplate', {
        name: tid || '?',
      })
      return
    }
    draft.templateId = tid
  }
  const next = [...localSteps.value]
  next[editIndex.value] = draft
  localSteps.value = next
  editOpen.value = false
  editIndex.value = null
  editDraft.value = null
  editError.value = ''
}

function removeStep(index: number) {
  const s = localSteps.value[index]
  if (!s || s.kind === 'prose' || s.kind === 'start' || s.kind === 'end') {
    return
  }
  const removedId = stepNodeId(s)
  localSteps.value = localSteps.value.filter((_, i) => i !== index)
  localEdges.value = localEdges.value.filter(
    (e) => e.source !== removedId && e.target !== removedId,
  )
  const positions = { ...localPositions.value }
  delete positions[removedId]
  localPositions.value = positions
  localError.value = ''
}

const displayError = computed(
  () => localError.value || props.saveError || loadError.value,
)

const canSave = computed(() => localSteps.value.length > 0)

const editDialogTitle = computed(() => {
  const k = editDraft.value?.kind
  if (k === 'tool') return t('settings.agent.editTool')
  if (k === 'branch') return t('settings.agent.editBranch')
  if (k === 'fork') return t('settings.agent.editFork')
  if (k === 'join') return t('settings.agent.editJoin')
  if (k === 'node') return t('settings.agent.editPluginNode')
  if (k === 'composite') return t('settings.agent.editComposite')
  if (k === 'prose') return t('settings.agent.editProse')
  return t('settings.agent.editTool')
})

function onSave() {
  localError.value = ''
  emit('update:saveError', '')
  const path = validateMainPathLocal(
    localSteps.value,
    localEdges.value,
    phaseOf,
  )
  if ('error' in path) {
    const key = `settings.agent.${path.error}`
    localError.value = te(key) ? t(key) : path.error
    return
  }
  emit('save', {
    root: {
      nodes: localSteps.value,
      edges: localEdges.value,
      ...(Object.keys(localPositions.value).length
        ? { positions: localPositions.value }
        : {}),
    },
    ...(localTemplates.value !== undefined
      ? { templates: localTemplates.value }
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
        <v-alert
          v-if="displayError"
          type="error"
          density="compact"
          variant="tonal"
          class="mb-2"
        >
          {{ displayError }}
        </v-alert>
        <div class="agent-graph-dialog__canvas">
          <AgentFlowCanvas
            :steps="localSteps"
            :edges="localEdges"
            :positions="localPositions"
            :phase-of="phaseOf"
            mode="edit"
            @update:graph="onUpdateGraph"
            @edit="openEdit"
            @remove="removeStep"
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

    <v-dialog
      v-model="editOpen"
      max-width="480"
    >
      <v-card v-if="editDraft">
        <v-card-title class="text-subtitle-2">
          {{ editDialogTitle }}
        </v-card-title>
        <v-card-text>
          <v-alert
            v-if="editError"
            type="error"
            density="compact"
            variant="tonal"
            class="mb-2"
          >
            {{ editError }}
          </v-alert>
          <template v-if="editDraft.kind === 'tool'">
            <v-switch
              v-model="editDraft.required"
              density="compact"
              color="primary"
              :label="$t('settings.agent.fieldRequired')"
              hide-details
              class="mb-2"
            />
            <v-switch
              v-model="editUnlimited"
              density="compact"
              color="primary"
              :label="$t('settings.agent.fieldUnlimited')"
              hide-details
              class="mb-2"
            />
            <v-text-field
              v-if="!editUnlimited"
              :model-value="
                typeof editDraft.maxCalls === 'number' ? editDraft.maxCalls : ''
              "
              type="number"
              min="1"
              max="32"
              density="compact"
              clearable
              :label="$t('settings.agent.fieldMaxCalls')"
              :hint="$t('settings.agent.fieldMaxCallsHint')"
              persistent-hint
              class="mb-2"
              @update:model-value="
                (v) => {
                  if (editDraft && editDraft.kind === 'tool') {
                    if (v === '' || v === null || v === undefined) {
                      editDraft.maxCalls = null
                    } else {
                      const n = Number(v)
                      editDraft.maxCalls = Number.isFinite(n) ? n : null
                    }
                  }
                }
              "
            />
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              class="mb-2"
            />
            <v-textarea
              v-model="editDraft.instruction"
              density="compact"
              rows="3"
              :label="$t('settings.agent.fieldInstruction')"
            />
          </template>
          <template v-else-if="editDraft.kind === 'branch'">
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              class="mb-2"
            />
            <v-select
              :model-value="editDraft.predicate?.type ?? 'prev_node_ok'"
              :items="[
                {
                  title: $t('settings.agent.predPrevNodeOk'),
                  value: 'prev_node_ok',
                },
                {
                  title: $t('settings.agent.predPrevOk'),
                  value: 'prev_tool_ok',
                },
                {
                  title: $t('settings.agent.predPrevCode'),
                  value: 'prev_tool_code',
                },
              ]"
              density="compact"
              :label="$t('settings.agent.fieldPredicate')"
              class="mb-2"
              @update:model-value="
                (v) => {
                  if (!editDraft || editDraft.kind !== 'branch') return
                  if (v === 'prev_tool_code') {
                    editDraft.predicate = {
                      type: 'prev_tool_code',
                      equals:
                        editDraft.predicate?.type === 'prev_tool_code'
                          ? editDraft.predicate.equals
                          : '',
                    }
                  } else if (v === 'prev_node_ok') {
                    editDraft.predicate = {
                      type: 'prev_node_ok',
                      ok:
                        editDraft.predicate?.type === 'prev_node_ok'
                          ? editDraft.predicate.ok
                          : true,
                    }
                  } else {
                    editDraft.predicate = {
                      type: 'prev_tool_ok',
                      ok:
                        editDraft.predicate?.type === 'prev_tool_ok'
                          ? editDraft.predicate.ok
                          : true,
                    }
                  }
                }
              "
            />
            <v-switch
              v-if="
                editDraft.predicate?.type === 'prev_tool_ok' ||
                editDraft.predicate?.type === 'prev_node_ok'
              "
              v-model="editDraft.predicate.ok"
              density="compact"
              color="primary"
              :label="$t('settings.agent.predOkTrue')"
              hide-details
              class="mb-2"
            />
            <v-text-field
              v-if="editDraft.predicate?.type === 'prev_tool_code'"
              v-model="editDraft.predicate.equals"
              density="compact"
              :label="$t('settings.agent.predCodeEquals')"
              :hint="$t('settings.agent.predCodeHint')"
              persistent-hint
              class="mb-2"
            />
          </template>
          <template v-else-if="editDraft.kind === 'fork'">
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              class="mb-2"
            />
            <v-text-field
              :model-value="
                typeof editDraft.maxStepsPerArm === 'number'
                  ? editDraft.maxStepsPerArm
                  : ''
              "
              type="number"
              min="1"
              max="32"
              density="compact"
              clearable
              :label="$t('settings.agent.fieldMaxStepsPerArm')"
              :hint="$t('settings.agent.fieldMaxStepsPerArmHint')"
              persistent-hint
              class="mb-2"
              @update:model-value="
                (v) => {
                  if (!editDraft || editDraft.kind !== 'fork') return
                  if (v === '' || v === null || v === undefined) {
                    delete editDraft.maxStepsPerArm
                  } else {
                    const n = Number(v)
                    editDraft.maxStepsPerArm = Number.isFinite(n)
                      ? Math.min(32, Math.max(1, Math.floor(n)))
                      : undefined
                  }
                }
              "
            />
          </template>
          <template v-else-if="editDraft.kind === 'join'">
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              hide-details
            />
          </template>
          <template v-else-if="editDraft.kind === 'composite'">
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              class="mb-2"
            />
            <v-select
              v-model="editDraft.templateId"
              density="compact"
              :items="templateItems"
              :label="$t('settings.agent.fieldTemplateId')"
              hide-details
            />
          </template>
          <template v-else-if="editDraft.kind === 'node'">
            <p class="text-body-2 mb-2">
              {{ editDraft.type }}
              <span class="text-medium-emphasis">({{ editDraft.pluginId }})</span>
            </p>
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              hide-details
            />
          </template>
          <template v-else-if="editDraft.kind === 'prose'">
            <v-textarea
              v-model="editDraft.instruction"
              density="compact"
              rows="3"
              :label="$t('settings.agent.fieldInstruction')"
            />
          </template>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn
            variant="text"
            @click="editOpen = false"
          >
            {{ $t('settings.agent.cancel') }}
          </v-btn>
          <v-btn
            color="primary"
            @click="saveEdit"
          >
            {{ $t('settings.agent.save') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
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
