<script setup lang="ts">
import AgentFlowCanvas from '@/components/settings/AgentFlowCanvas.vue'
import { useAgentSettingsStore } from '@/stores/agent-settings'
import type {
  AgentFlowEdgeConfig,
  AgentFlowPositions,
  AgentGraphTemplate,
  AgentNodeCatalogEntry,
  AgentPipelineStepConfig,
  AgentToolCatalogEntry,
} from '@/types/agent-settings'
import {
  seedEmptyTemplate,
  seedSampleBranchTemplate,
  stepNodeId,
  validateMainPathLocal,
  validateTemplateLocal,
} from '@/utils/agent-flow-graph'
import {
  buildAgentGraphExport,
  downloadAgentGraphExport,
  parseAgentGraphImport,
  type ParsedAgentGraphImport,
} from '@/utils/agent-graph-io'
import { readPluginLocaleMessage } from '@/utils/plugin-locale-text'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, toRaw, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t, te } = useI18n()
const store = useAgentSettingsStore()
const {
  loading,
  saving,
  errorText,
  settings,
  graph,
  tools,
  nodes: catalogNodes,
  usingDefaultPipeline,
  graphInvalid,
  graphInvalidDetail,
  effectiveSteps,
  effectiveEdges,
  effectivePositions,
} = storeToRefs(store)

let localIdSeq = 0
function nextLocalId(prefix: string): string {
  localIdSeq += 1
  return `${prefix}_${Date.now().toString(36)}_${localIdSeq.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

const nodeFilter = ref('')
const paletteOpen = ref(['system', 'control', 'plugin'])
const localSteps = ref<AgentPipelineStepConfig[]>([])
const localEdges = ref<AgentFlowEdgeConfig[]>([])
const localPositions = ref<AgentFlowPositions>({})
const localTemplates = ref<AgentGraphTemplate[]>([])
const editCanvasRef = ref<{
  clearEdges: () => void
  chainByVerticalOrder: () => void
  deleteSelectedEdges: () => void
  selectedEdgeCount: { value: number }
  getPlacementPosition: () => { x: number; y: number }
} | null>(null)
const drillCanvasRef = ref<{
  getPlacementPosition: () => { x: number; y: number }
} | null>(null)
const graphEditorOpen = ref(false)
const resetConfirmOpen = ref(false)
const importConfirmOpen = ref(false)
const importFileInputRef = ref<HTMLInputElement | null>(null)
const pendingImport = ref<ParsedAgentGraphImport | null>(null)
const editOpen = ref(false)
const editIndex = ref<number | null>(null)
const editDraft = ref<AgentPipelineStepConfig | null>(null)
const editUnlimited = ref(false)
const editError = ref('')
const stepsDirty = ref(false)
/** G3 下钻：编辑某一 GraphTemplate */
const drillOpen = ref(false)
const drillTemplateId = ref<string | null>(null)
const drillSteps = ref<AgentPipelineStepConfig[]>([])
const drillEdges = ref<AgentFlowEdgeConfig[]>([])
const drillPositions = ref<AgentFlowPositions>({})
const drillTitle = ref('')
const drillError = ref('')
const drillDirty = ref(false)
/** 串行化落盘，避免主图/下钻并发 PUT 后写覆盖 */
let persistChain: Promise<boolean> = Promise.resolve(true)

function enqueuePersist(task: () => Promise<boolean>): Promise<boolean> {
  const next = persistChain.then(task, task)
  persistChain = next.then(
    () => true,
    () => true,
  )
  return next
}

/** Vue Proxy 无法 structuredClone；步骤为纯 JSON 形 */
function cloneSteps(
  steps: AgentPipelineStepConfig[],
): AgentPipelineStepConfig[] {
  return JSON.parse(JSON.stringify(toRaw(steps))) as AgentPipelineStepConfig[]
}

function cloneStep(step: AgentPipelineStepConfig): AgentPipelineStepConfig {
  return JSON.parse(JSON.stringify(toRaw(step))) as AgentPipelineStepConfig
}

const agentModeOn = computed({
  get: () => settings.value?.agentMode === 'on',
  set: (v: boolean | null) => {
    void store.setAgentMode(v === true ? 'on' : 'off')
  },
})

const activatedToolNames = computed(() => {
  const set = new Set<string>()
  for (const s of localSteps.value) {
    if (s.kind === 'tool') set.add(s.toolName)
  }
  return set
})

const filterQ = computed(() => nodeFilter.value.trim().toLowerCase())

function matchQ(name: string, desc = ''): boolean {
  const q = filterQ.value
  if (!q) return true
  return name.toLowerCase().includes(q) || desc.toLowerCase().includes(q)
}

const systemTools = computed(() =>
  tools.value.filter((t) => t.source === 'core' && matchQ(t.name, t.description)),
)
const pluginTools = computed(() =>
  tools.value.filter(
    (t) => t.source === 'plugin' && matchQ(t.name, t.description),
  ),
)
const pluginNodes = computed(() =>
  (catalogNodes.value ?? []).filter(
    (n: AgentNodeCatalogEntry) =>
      matchQ(n.type, n.description) || matchQ(n.title ?? ''),
  ),
)
const selectedEdgeCount = computed(
  () => editCanvasRef.value?.selectedEdgeCount?.value ?? 0,
)
const showBranchPalette = computed(() =>
  matchQ('if', t('settings.agent.branchNode')) ||
  matchQ('else', t('settings.agent.branchNode')) ||
  matchQ('branch', t('settings.agent.branchNode')) ||
  matchQ(t('settings.agent.branchNode')),
)
const showForkPalette = computed(() =>
  matchQ('fork', t('settings.agent.forkNode')) ||
  matchQ('join', t('settings.agent.joinNode')) ||
  matchQ(t('settings.agent.forkNode')) ||
  matchQ(t('settings.agent.joinNode')),
)
const showCompositePalette = computed(() =>
  matchQ('composite', t('settings.agent.compositeNode')) ||
  matchQ('subgraph', t('settings.agent.compositeNode')) ||
  matchQ('子图', t('settings.agent.compositeNode')) ||
  matchQ(t('settings.agent.compositeNode')) ||
  matchQ(t('settings.agent.templatesSection')),
)

function cloneTemplates(list: AgentGraphTemplate[]): AgentGraphTemplate[] {
  return JSON.parse(JSON.stringify(toRaw(list))) as AgentGraphTemplate[]
}

function syncLocalFromStore() {
  const root = graph.value?.root
  const storedNodes = root?.nodes ?? []
  const storedTemplates = graph.value?.templates ?? []
  // 有落盘图（含暂时无效）→ 用原文编辑；仅空图才用 effective 种子
  const useStored =
    storedNodes.length > 0 || storedTemplates.length > 0
  if (useStored) {
    localSteps.value = cloneSteps(storedNodes)
    localEdges.value = JSON.parse(
      JSON.stringify(toRaw(root?.edges ?? [])),
    ) as AgentFlowEdgeConfig[]
    localPositions.value = JSON.parse(
      JSON.stringify(toRaw(root?.positions ?? {})),
    ) as AgentFlowPositions
  } else {
    localSteps.value = cloneSteps(effectiveSteps.value)
    localEdges.value = JSON.parse(
      JSON.stringify(toRaw(effectiveEdges.value ?? [])),
    ) as AgentFlowEdgeConfig[]
    localPositions.value = JSON.parse(
      JSON.stringify(toRaw(effectivePositions.value ?? {})),
    ) as AgentFlowPositions
  }
  localTemplates.value = cloneTemplates(storedTemplates)
  // 禁止无边时按 steps 数组静默串链；边由服务端种子或用户手连
  stepsDirty.value = false
  if (!graphInvalid.value) {
    errorText.value = ''
  }
}

function openGraphEditor() {
  ensureSkeleton()
  graphEditorOpen.value = true
}

function requestResetDefault() {
  resetConfirmOpen.value = true
}

function confirmResetDefault() {
  resetConfirmOpen.value = false
  resetToDefaultPipeline()
}

function exportGraph() {
  const envelope = buildAgentGraphExport({
    nodes: localSteps.value,
    edges: localEdges.value,
    positions: localPositions.value,
    templates: localTemplates.value,
  })
  const stamp = new Date().toISOString().slice(0, 10)
  downloadAgentGraphExport(envelope, `agent-graph-${stamp}.json`)
}

function requestImportGraph() {
  if (saving.value || loading.value) return
  importFileInputRef.value?.click()
}

async function onImportGraphFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  let text: string
  try {
    text = await file.text()
  } catch {
    errorText.value = t('settings.agent.errImportRead')
    return
  }
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch {
    errorText.value = t('settings.agent.errImportInvalid')
    return
  }
  try {
    pendingImport.value = parseAgentGraphImport(raw)
    importConfirmOpen.value = true
    errorText.value = ''
  } catch (e) {
    const code = e instanceof Error ? e.message : ''
    if (code === 'agent_graph_import_schema') {
      errorText.value = t('settings.agent.errImportSchema')
    } else {
      errorText.value = t('settings.agent.errImportInvalid')
    }
    pendingImport.value = null
  }
}

function cancelImportGraph() {
  importConfirmOpen.value = false
  pendingImport.value = null
}

/** 整图替换前丢弃下钻/节点编辑态，避免旧子图 dirty 写回覆盖导入结果 */
function discardTransientEditors() {
  drillOpen.value = false
  drillTemplateId.value = null
  drillDirty.value = false
  drillSteps.value = []
  drillEdges.value = []
  drillPositions.value = {}
  drillTitle.value = ''
  drillError.value = ''
  editOpen.value = false
  editIndex.value = null
  editDraft.value = null
  editError.value = ''
  editUnlimited.value = false
}

function confirmImportGraph() {
  const parsed = pendingImport.value
  importConfirmOpen.value = false
  pendingImport.value = null
  if (!parsed) return
  discardTransientEditors()
  const snapshot = {
    steps: cloneSteps(localSteps.value),
    edges: JSON.parse(JSON.stringify(localEdges.value)) as AgentFlowEdgeConfig[],
    positions: JSON.parse(
      JSON.stringify(localPositions.value),
    ) as AgentFlowPositions,
    templates: cloneTemplates(localTemplates.value),
  }
  const steps = cloneSteps(parsed.root.nodes)
  const edges = JSON.parse(
    JSON.stringify(parsed.root.edges ?? []),
  ) as AgentFlowEdgeConfig[]
  const positions = JSON.parse(
    JSON.stringify(parsed.root.positions ?? {}),
  ) as AgentFlowPositions
  const templates = cloneTemplates(parsed.templates)
  localSteps.value = steps
  localEdges.value = edges
  localPositions.value = positions
  localTemplates.value = templates
  stepsDirty.value = true
  void persistGraph({ steps, edges, positions, templates }).then((ok) => {
    if (!ok) {
      localSteps.value = snapshot.steps
      localEdges.value = snapshot.edges
      localPositions.value = snapshot.positions
      localTemplates.value = snapshot.templates
      stepsDirty.value = false
    }
  })
}

watch([effectiveSteps, settings, graph], () => {
  if (!stepsDirty.value) syncLocalFromStore()
})

onMounted(async () => {
  await store.load()
  syncLocalFromStore()
})

function proseIndex(): number {
  return localSteps.value.findIndex((s) => s.kind === 'prose')
}

/** 保证 start / prose / end 各一枚；不重排、不自动连边 */
function ensureSkeleton(): void {
  const hasStart = localSteps.value.some((s) => s.kind === 'start')
  const hasEnd = localSteps.value.some((s) => s.kind === 'end')
  const hasProse = proseIndex() >= 0
  const next = [...localSteps.value]
  if (!hasStart) next.unshift({ kind: 'start' })
  if (!hasProse) next.push({ kind: 'prose' })
  if (!hasEnd) next.push({ kind: 'end' })
  localSteps.value = next
}

function phaseOf(name: string): 'read' | 'write' | undefined {
  return tools.value.find((t) => t.name === name)?.phase
}

function resolveToolUiTitle(entry: AgentToolCatalogEntry): string {
  if (entry.source === 'core') {
    const key = `settings.agent.catalog.${entry.name}.title`
    if (te(key)) return t(key)
  }
  if (entry.pluginId && entry.uiTitleKey) {
    return (
      readPluginLocaleMessage(entry.pluginId, entry.uiTitleKey)?.trim() ||
      entry.name
    )
  }
  return entry.name
}

function resolveToolUiDescription(entry: AgentToolCatalogEntry): string {
  if (entry.source === 'core') {
    const key = `settings.agent.catalog.${entry.name}.desc`
    if (te(key)) return t(key)
  }
  if (entry.pluginId && entry.uiDescriptionKey) {
    return (
      readPluginLocaleMessage(entry.pluginId, entry.uiDescriptionKey)?.trim() ||
      ''
    )
  }
  return ''
}

function resolveNodeUiTitle(entry: AgentNodeCatalogEntry): string {
  if (entry.titleKey) {
    const loc = readPluginLocaleMessage(entry.pluginId, entry.titleKey)?.trim()
    if (loc) return loc
  }
  return entry.title?.trim() || entry.type
}

function resolveNodeUiDescription(entry: AgentNodeCatalogEntry): string {
  if (entry.descriptionKey) {
    return (
      readPluginLocaleMessage(entry.pluginId, entry.descriptionKey)?.trim() ||
      ''
    )
  }
  return entry.description?.trim() || ''
}

function isGeneratedToolTitle(title: string, toolName: string): boolean {
  const s = title.trim()
  if (!s || s === toolName) return true
  if (s.includes('·') && s.includes(toolName)) return true
  if (/^Required search/i.test(s)) return true
  if (/^(Read|Write)\s*·/i.test(s)) return true
  return false
}

/** 画布标题：用户自定义优先；生成态英文 title 忽略，改用人机 i18n */
function labelOf(step: AgentPipelineStepConfig): string {
  if (step.kind === 'start') return t('settings.agent.startNode')
  if (step.kind === 'end') return t('settings.agent.endNode')
  if (step.kind === 'prose') return t('settings.agent.proseNode')
  if (step.kind === 'branch') {
    const custom = step.title?.trim()
    if (custom) return custom
    return t('settings.agent.branchNode')
  }
  if (step.kind === 'fork') {
    const custom = step.title?.trim()
    if (custom) return custom
    return t('settings.agent.forkNode')
  }
  if (step.kind === 'join') {
    const custom = step.title?.trim()
    if (custom) return custom
    return t('settings.agent.joinNode')
  }
  if (step.kind === 'composite') {
    const custom = step.title?.trim()
    if (custom) return custom
    const tpl = localTemplates.value.find((x) => x.id === step.templateId)
    return tpl?.title?.trim() || t('settings.agent.compositeNode')
  }
  if (step.kind === 'tool') {
    const entry = tools.value.find((x) => x.name === step.toolName)
    const ui = entry ? resolveToolUiTitle(entry) : step.toolName
    const custom = step.title?.trim()
    if (custom && !isGeneratedToolTitle(custom, step.toolName)) return custom
    return ui
  }
  if (step.kind === 'node') {
    const entry = catalogNodes.value.find(
      (n) => n.pluginId === step.pluginId && n.type === step.type,
    )
    const ui = entry ? resolveNodeUiTitle(entry) : step.type
    const custom = step.title?.trim()
    // 仅当自定义标题不同于 type / 目录原始 title 时保留
    if (custom && custom !== step.type && custom !== entry?.title) {
      return custom
    }
    return ui
  }
  return ''
}

/** 编辑弹窗人机简介（非模型 description） */
function uiDescriptionOf(step: AgentPipelineStepConfig): string {
  if (step.kind === 'tool') {
    const entry = tools.value.find((x) => x.name === step.toolName)
    return entry ? resolveToolUiDescription(entry) : ''
  }
  if (step.kind === 'node') {
    const entry = catalogNodes.value.find(
      (n) => n.pluginId === step.pluginId && n.type === step.type,
    )
    return entry ? resolveNodeUiDescription(entry) : ''
  }
  if (step.kind === 'prose') return t('settings.agent.proseNodeHint')
  if (step.kind === 'start') return t('settings.agent.startNodeHint')
  if (step.kind === 'end') return t('settings.agent.endNodeHint')
  if (step.kind === 'branch') return t('settings.agent.branchNodeHint')
  if (step.kind === 'fork') return t('settings.agent.forkNodeHint')
  if (step.kind === 'join') return t('settings.agent.joinNodeHint')
  if (step.kind === 'composite') return t('settings.agent.compositeNodeHint')
  return ''
}

const editCatalogDescription = computed(() => {
  const d = editDraft.value
  if (!d) return ''
  return uiDescriptionOf(d).trim()
})

function validateTemplatesLocal(
  templates: AgentGraphTemplate[],
): string | null {
  const seen = new Set<string>()
  for (const tpl of templates) {
    const id = tpl.id.trim()
    if (!id) return t('settings.agent.errTemplateId')
    if (seen.has(id)) return t('settings.agent.errDuplicateTemplate')
    seen.add(id)
    const pathResult = validateTemplateLocal(tpl.nodes, tpl.edges ?? [])
    if ('error' in pathResult) return t(`settings.agent.${pathResult.error}`)
    const onPath = new Set(pathResult.pathIds)
    for (const s of tpl.nodes) {
      const nid = stepNodeId(s)
      if (!onPath.has(nid)) continue
      if (s.kind === 'tool' && !phaseOf(s.toolName)) {
        return t('settings.agent.errUnknownTool', { name: s.toolName })
      }
    }
  }
  return null
}

function validateLocal(
  steps: AgentPipelineStepConfig[],
  edges: AgentFlowEdgeConfig[],
  templates: AgentGraphTemplate[] = localTemplates.value,
): string | null {
  const tplErr = validateTemplatesLocal(templates)
  if (tplErr) return tplErr
  if (steps.length === 0) return null
  const tplIds = new Set(templates.map((t) => t.id.trim()))
  const seenTools = new Set<string>()
  const seenBranch = new Set<string>()
  const seenFork = new Set<string>()
  const seenJoin = new Set<string>()
  const seenComposite = new Set<string>()
  const seenNodeIds = new Set<string>()
  for (const s of steps) {
    if (s.kind === 'tool') {
      if (seenTools.has(s.toolName)) return t('settings.agent.errDuplicateTool')
      seenTools.add(s.toolName)
    } else if (s.kind === 'branch') {
      if (seenBranch.has(s.id)) return t('settings.agent.errDuplicateBranch')
      seenBranch.add(s.id)
    } else if (s.kind === 'fork') {
      if (seenFork.has(s.id)) return t('settings.agent.errDuplicateFork')
      seenFork.add(s.id)
    } else if (s.kind === 'join') {
      if (seenJoin.has(s.id)) return t('settings.agent.errDuplicateJoin')
      seenJoin.add(s.id)
    } else if (s.kind === 'composite') {
      if (seenComposite.has(s.id)) return t('settings.agent.errDuplicateComposite')
      seenComposite.add(s.id)
      if (!s.templateId.trim() || !tplIds.has(s.templateId.trim())) {
        return t('settings.agent.errUnknownTemplate', {
          name: s.templateId || '?',
        })
      }
    } else if (s.kind === 'node') {
      if (seenNodeIds.has(s.id)) return t('settings.agent.errDuplicateNodeId')
      seenNodeIds.add(s.id)
    }
  }
  const pathResult = validateMainPathLocal(steps, edges, phaseOf)
  if ('error' in pathResult) return t(`settings.agent.${pathResult.error}`)
  const onPath = new Set(pathResult.pathIds)
  const knownNodes = new Set(
    (catalogNodes.value ?? []).map((n) => `${n.pluginId}:${n.type}`),
  )
  for (const s of steps) {
    const id = stepNodeId(s)
    if (!onPath.has(id)) continue
    if (s.kind === 'tool' && !phaseOf(s.toolName)) {
      return t('settings.agent.errUnknownTool', { name: s.toolName })
    }
    if (s.kind === 'node') {
      const key = `${s.pluginId}:${s.type}`
      if (knownNodes.size > 0 && !knownNodes.has(key)) {
        return t('settings.agent.errUnknownNode', { name: s.type })
      }
    }
  }
  return null
}

async function persistGraph(payload?: {
  steps: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions?: AgentFlowPositions
  templates?: AgentGraphTemplate[]
}): Promise<boolean> {
  const steps = payload?.steps ?? localSteps.value
  const edges = payload?.edges ?? localEdges.value
  const positions = payload?.positions ?? localPositions.value
  const templates = payload?.templates ?? localTemplates.value
  // 无效拓扑仍落盘，避免编辑中途丢图；错误仅提示
  const err = validateLocal(steps, edges, templates)
  errorText.value = err ?? ''
  return enqueuePersist(async () => {
    const ok = await store.saveGraph({ steps, edges, positions, templates })
    if (ok) {
      stepsDirty.value = false
      if (payload) {
        if (steps.length === 0 && (templates?.length ?? 0) === 0) {
          syncLocalFromStore()
        } else {
          localSteps.value = cloneSteps(steps)
          localEdges.value = JSON.parse(
            JSON.stringify(edges),
          ) as AgentFlowEdgeConfig[]
          localPositions.value = JSON.parse(
            JSON.stringify(positions),
          ) as AgentFlowPositions
          localTemplates.value = cloneTemplates(templates)
        }
      }
      // 保存后 load 可能带回 graphInvalid；保留校验提示
      if (err) errorText.value = err
    }
    return ok
  })
}

function placeStep(step: AgentPipelineStepConfig): AgentFlowPositions {
  const id = stepNodeId(step)
  const pos =
    editCanvasRef.value?.getPlacementPosition?.() ?? { x: 40, y: 40 }
  return { ...localPositions.value, [id]: pos }
}

function activateTool(tool: AgentToolCatalogEntry) {
  if (activatedToolNames.value.has(tool.name)) return
  ensureSkeleton()
  const step: AgentPipelineStepConfig = {
    kind: 'tool',
    toolName: tool.name,
    required: tool.source === 'core',
    maxCalls:
      !Number.isFinite(tool.maxCallsPerTurn) || tool.maxCallsPerTurn > 32
        ? 'unlimited'
        : tool.maxCallsPerTurn,
  }
  // 新工具默认为孤儿，由用户连入主路径
  const next = [...localSteps.value, step]
  const positions = placeStep(step)
  localSteps.value = next
  localPositions.value = positions
  stepsDirty.value = true
  void persistGraph({
    steps: next,
    edges: localEdges.value,
    positions,
  })
}

function addBranchNode() {
  ensureSkeleton()
  const id = nextLocalId('br')
  const step: AgentPipelineStepConfig = {
    kind: 'branch',
    id,
    predicate: { type: 'prev_node_ok', ok: true },
  }
  const next = [...localSteps.value, step]
  const positions = placeStep(step)
  localSteps.value = next
  localPositions.value = positions
  stepsDirty.value = true
  void persistGraph({
    steps: next,
    edges: localEdges.value,
    positions,
  })
}

function addForkNode() {
  ensureSkeleton()
  const id = nextLocalId('fk')
  const step: AgentPipelineStepConfig = { kind: 'fork', id }
  const next = [...localSteps.value, step]
  const positions = placeStep(step)
  localSteps.value = next
  localPositions.value = positions
  stepsDirty.value = true
  void persistGraph({
    steps: next,
    edges: localEdges.value,
    positions,
  })
}

function addJoinNode() {
  ensureSkeleton()
  const id = nextLocalId('jn')
  const step: AgentPipelineStepConfig = { kind: 'join', id, wait: 'all' }
  const next = [...localSteps.value, step]
  const positions = placeStep(step)
  localSteps.value = next
  localPositions.value = positions
  stepsDirty.value = true
  void persistGraph({
    steps: next,
    edges: localEdges.value,
    positions,
  })
}

function addPluginNode(entry: AgentNodeCatalogEntry) {
  ensureSkeleton()
  const id = nextLocalId('nd')
  const step: AgentPipelineStepConfig = {
    kind: 'node',
    id,
    type: entry.type,
    pluginId: entry.pluginId,
  }
  const next = [...localSteps.value, step]
  const positions = placeStep(step)
  localSteps.value = next
  localPositions.value = positions
  stepsDirty.value = true
  void persistGraph({
    steps: next,
    edges: localEdges.value,
    positions,
  })
}

function addEmptyTemplate() {
  const id = nextLocalId('tpl')
  const tpl = seedEmptyTemplate(id, t('settings.agent.newTemplateTitle'))
  const next = [...localTemplates.value, tpl]
  localTemplates.value = next
  stepsDirty.value = true
  void persistGraph({
    steps: localSteps.value,
    edges: localEdges.value,
    positions: localPositions.value,
    templates: next,
  }).then((ok) => {
    if (ok) openDrillDown(id)
  })
}

function importSampleTemplate() {
  const sample = seedSampleBranchTemplate()
  if (localTemplates.value.some((t) => t.id === sample.id)) {
    errorText.value = t('settings.agent.errSampleAlreadyImported')
    return
  }
  const next = [...localTemplates.value, sample]
  localTemplates.value = next
  stepsDirty.value = true
  void persistGraph({
    steps: localSteps.value,
    edges: localEdges.value,
    positions: localPositions.value,
    templates: next,
  })
}

function addCompositeNode(templateId?: string) {
  if (localTemplates.value.length === 0) {
    errorText.value = t('settings.agent.errNeedTemplateFirst')
    return
  }
  const tid =
    (typeof templateId === 'string' && templateId.trim()) ||
    localTemplates.value[localTemplates.value.length - 1]!.id
  if (!localTemplates.value.some((x) => x.id === tid)) {
    errorText.value = t('settings.agent.errUnknownTemplate', { name: tid })
    return
  }
  ensureSkeleton()
  const id = nextLocalId('cp')
  const step: AgentPipelineStepConfig = {
    kind: 'composite',
    id,
    templateId: tid,
  }
  const next = [...localSteps.value, step]
  const positions = placeStep(step)
  localSteps.value = next
  localPositions.value = positions
  stepsDirty.value = true
  void persistGraph({
    steps: next,
    edges: localEdges.value,
    positions,
    templates: localTemplates.value,
  })
}

function removeTemplate(templateId: string) {
  const tid = templateId.trim()
  if (!tid) return
  if (drillOpen.value && drillTemplateId.value === tid) {
    drillOpen.value = false
    drillTemplateId.value = null
  }
  const snapshot = {
    steps: cloneSteps(localSteps.value),
    edges: JSON.parse(JSON.stringify(localEdges.value)) as AgentFlowEdgeConfig[],
    positions: JSON.parse(
      JSON.stringify(localPositions.value),
    ) as AgentFlowPositions,
    templates: cloneTemplates(localTemplates.value),
  }
  const templates = localTemplates.value.filter((x) => x.id !== tid)
  const removedCompositeIds = new Set(
    localSteps.value
      .filter(
        (s): s is Extract<AgentPipelineStepConfig, { kind: 'composite' }> =>
          s.kind === 'composite' && s.templateId === tid,
      )
      .map((s) => stepNodeId(s)),
  )
  const steps = localSteps.value.filter(
    (s) => !(s.kind === 'composite' && s.templateId === tid),
  )
  const edges = localEdges.value.filter(
    (e) =>
      !removedCompositeIds.has(e.source) && !removedCompositeIds.has(e.target),
  )
  const positions = { ...localPositions.value }
  for (const nid of removedCompositeIds) delete positions[nid]
  localTemplates.value = templates
  localSteps.value = steps
  localEdges.value = edges
  localPositions.value = positions
  stepsDirty.value = true
  void persistGraph({
    steps,
    edges,
    positions,
    templates,
  }).then((ok) => {
    if (!ok) {
      localSteps.value = snapshot.steps
      localEdges.value = snapshot.edges
      localPositions.value = snapshot.positions
      localTemplates.value = snapshot.templates
    }
  })
}

function openDrillDown(templateId: string) {
  const tpl = localTemplates.value.find((t) => t.id === templateId)
  if (!tpl) return
  drillTemplateId.value = templateId
  drillTitle.value = tpl.title?.trim() || templateId
  drillSteps.value = cloneSteps(tpl.nodes)
  drillEdges.value = JSON.parse(
    JSON.stringify(tpl.edges ?? []),
  ) as AgentFlowEdgeConfig[]
  drillPositions.value = JSON.parse(
    JSON.stringify(tpl.positions ?? {}),
  ) as AgentFlowPositions
  drillError.value = ''
  drillDirty.value = false
  drillOpen.value = true
}

function placeDrillStep(step: AgentPipelineStepConfig): AgentFlowPositions {
  const id = stepNodeId(step)
  const pos =
    drillCanvasRef.value?.getPlacementPosition?.() ?? { x: 40, y: 40 }
  return { ...drillPositions.value, [id]: pos }
}

async function persistDrillGraph(payload?: {
  steps: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions: AgentFlowPositions
}): Promise<boolean> {
  const tid = drillTemplateId.value
  if (!tid) return false
  const steps = payload?.steps ?? drillSteps.value
  const edges = payload?.edges ?? drillEdges.value
  const positions = payload?.positions ?? drillPositions.value
  const pathResult = validateTemplateLocal(steps, edges)
  drillError.value =
    'error' in pathResult ? t(`settings.agent.${pathResult.error}`) : ''
  drillSteps.value = steps
  drillEdges.value = edges
  drillPositions.value = positions
  drillDirty.value = true
  const nextTpl: AgentGraphTemplate = {
    id: tid,
    title: drillTitle.value.trim() || undefined,
    nodes: cloneSteps(steps),
    edges: JSON.parse(JSON.stringify(edges)) as AgentFlowEdgeConfig[],
    positions: JSON.parse(JSON.stringify(positions)) as AgentFlowPositions,
  }
  const templates = localTemplates.value.map((t) =>
    t.id === tid ? nextTpl : t,
  )
  localTemplates.value = templates
  stepsDirty.value = true
  // 子图暂时无效也落盘，避免下钻编辑丢失
  const ok = await persistGraph({
    steps: localSteps.value,
    edges: localEdges.value,
    positions: localPositions.value,
    templates,
  })
  if (ok) drillDirty.value = false
  if ('error' in pathResult) {
    drillError.value = t(`settings.agent.${pathResult.error}`)
  }
  return ok
}

function onDrillCanvasGraph(payload: {
  steps: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions: AgentFlowPositions
}) {
  if (saving.value) return
  drillSteps.value = payload.steps
  drillEdges.value = payload.edges
  drillPositions.value = payload.positions
  drillDirty.value = true
  void persistDrillGraph(payload)
}

function drillActivateTool(tool: AgentToolCatalogEntry) {
  if (drillSteps.value.some((s) => s.kind === 'tool' && s.toolName === tool.name)) {
    return
  }
  const step: AgentPipelineStepConfig = {
    kind: 'tool',
    toolName: tool.name,
    required: tool.source === 'core',
    maxCalls:
      !Number.isFinite(tool.maxCallsPerTurn) || tool.maxCallsPerTurn > 32
        ? 'unlimited'
        : tool.maxCallsPerTurn,
  }
  const steps = [...drillSteps.value, step]
  const positions = placeDrillStep(step)
  persistDrillGraph({ steps, edges: drillEdges.value, positions })
}

function drillAddBranch() {
  const id = nextLocalId('br')
  const step: AgentPipelineStepConfig = {
    kind: 'branch',
    id,
    predicate: { type: 'prev_node_ok', ok: true },
  }
  const steps = [...drillSteps.value, step]
  const positions = placeDrillStep(step)
  persistDrillGraph({ steps, edges: drillEdges.value, positions })
}

function drillAddPluginNode(entry: AgentNodeCatalogEntry) {
  const id = nextLocalId('nd')
  const step: AgentPipelineStepConfig = {
    kind: 'node',
    id,
    type: entry.type,
    pluginId: entry.pluginId,
  }
  const steps = [...drillSteps.value, step]
  const positions = placeDrillStep(step)
  persistDrillGraph({ steps, edges: drillEdges.value, positions })
}

function drillRemoveStep(index: number) {
  const s = drillSteps.value[index]
  if (!s || s.kind === 'start' || s.kind === 'end') return
  const removedId = stepNodeId(s)
  const steps = drillSteps.value.filter((_, i) => i !== index)
  const edges = drillEdges.value.filter(
    (e) => e.source !== removedId && e.target !== removedId,
  )
  const positions = { ...drillPositions.value }
  delete positions[removedId]
  const pathResult = validateTemplateLocal(steps, edges)
  if ('error' in pathResult) {
    drillError.value = t(`settings.agent.${pathResult.error}`)
  }
  // 与主图一致：断路径也落盘，避免刷新丢编辑
  persistDrillGraph({ steps, edges, positions })
}

function drillOpenEdit(index: number) {
  // 子图内复用主编辑弹窗（禁 prose/fork/join/composite）
  const s = drillSteps.value[index]
  if (!s || s.kind === 'start' || s.kind === 'end') return
  editIndex.value = index
  editDraft.value = cloneStep(s)
  editUnlimited.value =
    s.kind === 'tool' && s.maxCalls === 'unlimited'
  editError.value = ''
  editOpen.value = true
}

async function closeDrillDown() {
  if (drillDirty.value && drillTemplateId.value) {
    await persistDrillGraph()
  }
  drillOpen.value = false
  drillTemplateId.value = null
}

function removeStep(index: number) {
  const s = localSteps.value[index]
  if (!s || s.kind === 'prose' || s.kind === 'start' || s.kind === 'end') {
    return
  }
  const snapshot = {
    steps: cloneSteps(localSteps.value),
    edges: JSON.parse(JSON.stringify(localEdges.value)) as AgentFlowEdgeConfig[],
    positions: JSON.parse(
      JSON.stringify(localPositions.value),
    ) as AgentFlowPositions,
  }
  const removedId = stepNodeId(s)
  const next = localSteps.value.filter((_, i) => i !== index)
  const edges = localEdges.value.filter(
    (e) => e.source !== removedId && e.target !== removedId,
  )
  const positions = { ...localPositions.value }
  delete positions[removedId]
  localSteps.value = next
  localEdges.value = edges
  localPositions.value = positions
  stepsDirty.value = true
  // 断主路径也落盘，避免刷新丢编辑；仍提示错误
  void persistGraph({ steps: next, edges, positions }).then((ok) => {
    if (!ok) {
      localSteps.value = snapshot.steps
      localEdges.value = snapshot.edges
      localPositions.value = snapshot.positions
    }
  })
}

function onCanvasGraph(payload: {
  steps: AgentPipelineStepConfig[]
  edges: AgentFlowEdgeConfig[]
  positions: AgentFlowPositions
}) {
  // 始终接受本地布局/连线；无效拓扑也落盘，避免刷新丢图
  localSteps.value = payload.steps
  localEdges.value = payload.edges
  localPositions.value = payload.positions
  stepsDirty.value = true
  void persistGraph(payload)
}

function openEdit(index: number) {
  const s = localSteps.value[index]
  if (!s) return
  editIndex.value = index
  editDraft.value = cloneStep(s)
  if (s.kind === 'tool') {
    editUnlimited.value = s.maxCalls === 'unlimited'
    if (s.maxCalls === null || s.maxCalls === undefined) {
      editDraft.value = { ...s, maxCalls: null }
    }
  } else {
    editUnlimited.value = false
  }
  editError.value = ''
  editOpen.value = true
}

function saveEdit() {
  const draft = editDraft.value
  const idx = editIndex.value
  if (!draft || idx === null) return
  if (draft.kind === 'tool') {
    if (editUnlimited.value) {
      draft.maxCalls = 'unlimited'
    } else if (
      typeof draft.maxCalls === 'number' &&
      Number.isFinite(draft.maxCalls)
    ) {
      const n = Math.round(draft.maxCalls)
      if (n < 1) {
        editError.value = t('settings.agent.errMaxCalls')
        return
      }
      draft.maxCalls = Math.min(32, n)
    } else {
      draft.maxCalls = null
    }
  }
  if (
    draft.kind === 'branch' &&
    draft.predicate?.type === 'prev_tool_code' &&
    !draft.predicate.equals.trim()
  ) {
    editError.value = t('settings.agent.errBranchCode')
    return
  }
  if (draft.kind === 'composite') {
    const tid = draft.templateId.trim()
    if (!tid || !localTemplates.value.some((t) => t.id === tid)) {
      editError.value = t('settings.agent.errUnknownTemplate', {
        name: tid || '?',
      })
      return
    }
    draft.templateId = tid
  }
  // 下钻层打开时，编辑的是模板内节点
  if (drillOpen.value && drillTemplateId.value) {
    const next = [...drillSteps.value]
    next[idx] = draft
    const pathResult = validateTemplateLocal(next, drillEdges.value)
    if ('error' in pathResult) {
      editError.value = t(`settings.agent.${pathResult.error}`)
      return
    }
    editOpen.value = false
    persistDrillGraph({
      steps: next,
      edges: drillEdges.value,
      positions: drillPositions.value,
    })
    return
  }
  const next = [...localSteps.value]
  next[idx] = draft
  const err = validateLocal(next, localEdges.value)
  if (err) {
    editError.value = err
    return
  }
  localSteps.value = next
  editOpen.value = false
  stepsDirty.value = true
  void persistGraph({
    steps: next,
    edges: localEdges.value,
    positions: localPositions.value,
  })
}

function resetToDefaultPipeline() {
  // 落盘空文档 → GET 用最小种子 + usingDefault；禁止写回旧多工具链
  discardTransientEditors()
  stepsDirty.value = true
  void persistGraph({
    steps: [],
    edges: [],
    positions: {},
    templates: [],
  }).then((ok) => {
    if (ok) syncLocalFromStore()
  })
}
</script>

<template>
  <div class="agent-settings">
    <div class="d-flex align-center flex-wrap ga-3 mb-2">
      <div class="text-h6">{{ $t('settings.agent.title') }}</div>
      <v-spacer />
      <v-switch
        v-model="agentModeOn"
        color="primary"
        density="compact"
        hide-details
        :loading="saving"
        :disabled="loading"
        :label="$t('settings.agent.mode')"
      />
    </div>
    <p class="text-medium-emphasis text-body-2 mb-4">
      {{ $t('settings.agent.modeHint') }}
    </p>

    <v-alert
      v-if="errorText"
      type="error"
      density="compact"
      variant="tonal"
      class="mb-3"
      closable
      @click:close="errorText = ''"
    >
      {{ errorText }}
    </v-alert>

    <v-alert
      v-if="graphInvalid && !stepsDirty"
      type="warning"
      density="compact"
      variant="tonal"
      class="mb-3"
    >
      {{ $t('settings.agent.graphInvalidBanner') }}
      <span
        v-if="graphInvalidDetail"
        class="text-caption d-block mt-1"
      >
        {{ graphInvalidDetail }}
      </span>
    </v-alert>

    <v-alert
      v-if="usingDefaultPipeline && !stepsDirty"
      type="info"
      density="compact"
      variant="tonal"
      class="mb-3"
    >
      {{ $t('settings.agent.usingDefault') }}
    </v-alert>

    <v-progress-linear v-if="loading" indeterminate class="mb-3" />

    <v-card variant="outlined" class="pa-3">
      <div class="d-flex align-center mb-2 flex-wrap ga-2">
        <div class="text-subtitle-2">
          {{ $t('settings.agent.activePipeline') }}
        </div>
        <v-spacer />
        <v-btn
          size="small"
          variant="text"
          :disabled="loading || saving"
          @click="exportGraph"
        >
          {{ $t('settings.agent.exportGraph') }}
        </v-btn>
        <v-btn
          size="small"
          variant="text"
          :disabled="loading || saving"
          @click="requestImportGraph"
        >
          {{ $t('settings.agent.importGraph') }}
        </v-btn>
        <v-btn
          size="small"
          color="primary"
          variant="tonal"
          :disabled="loading"
          @click="openGraphEditor"
        >
          {{ $t('settings.agent.editGraph') }}
        </v-btn>
        <v-btn
          size="small"
          variant="outlined"
          color="error"
          :disabled="saving || (usingDefaultPipeline && !stepsDirty)"
          @click="requestResetDefault"
        >
          {{ $t('settings.agent.resetDefault') }}
        </v-btn>
      </div>
      <input
        ref="importFileInputRef"
        type="file"
        accept="application/json,.json"
        class="agent-settings__file-input"
        @change="onImportGraphFileChange"
      />
      <p class="text-caption text-medium-emphasis mb-2">
        {{ $t('settings.agent.pipelineHint') }}
      </p>
      <AgentFlowCanvas
        mode="preview"
        :steps="localSteps"
        :edges="localEdges"
        :positions="localPositions"
        :phase-of="phaseOf"
        :label-of="labelOf"
      />
    </v-card>

    <v-dialog
      v-model="graphEditorOpen"
      content-class="agent-graph-dialog-surface"
      scrim="true"
      persistent
    >
      <v-card class="agent-graph-dialog d-flex flex-column">
        <v-toolbar density="comfortable" color="surface" class="flex-grow-0">
          <v-toolbar-title>{{ $t('settings.agent.editGraphTitle') }}</v-toolbar-title>
          <v-spacer />
          <v-btn
            size="small"
            variant="text"
            :disabled="saving || selectedEdgeCount < 1"
            @click="editCanvasRef?.deleteSelectedEdges()"
          >
            {{ $t('settings.agent.deleteSelectedEdges') }}
          </v-btn>
          <v-btn
            size="small"
            variant="text"
            :disabled="saving || localEdges.length === 0"
            @click="editCanvasRef?.clearEdges()"
          >
            {{ $t('settings.agent.clearEdges') }}
          </v-btn>
          <v-btn
            size="small"
            variant="text"
            :disabled="saving || localSteps.length < 2"
            @click="editCanvasRef?.chainByVerticalOrder()"
          >
            {{ $t('settings.agent.chainByOrder') }}
          </v-btn>
          <v-btn
            size="small"
            variant="text"
            class="ms-2"
            :disabled="saving"
            @click="exportGraph"
          >
            {{ $t('settings.agent.exportGraph') }}
          </v-btn>
          <v-btn
            size="small"
            variant="text"
            :disabled="saving"
            @click="requestImportGraph"
          >
            {{ $t('settings.agent.importGraph') }}
          </v-btn>
          <v-btn
            size="small"
            variant="outlined"
            color="error"
            class="ms-2"
            :disabled="saving || (usingDefaultPipeline && !stepsDirty)"
            @click="requestResetDefault"
          >
            {{ $t('settings.agent.resetDefault') }}
          </v-btn>
          <v-btn
            icon="mdi-close"
            :aria-label="$t('settings.agent.closeGraphEditor')"
            @click="graphEditorOpen = false"
          />
        </v-toolbar>
        <div class="agent-graph-dialog__body">
          <aside class="agent-graph-dialog__tools">
            <div class="text-subtitle-2 mb-2">
              {{ $t('settings.agent.availableNodes') }}
            </div>
            <p class="text-caption text-medium-emphasis mb-2">
              {{ $t('settings.agent.graphEditorHint') }}
            </p>
            <v-text-field
              v-model="nodeFilter"
              density="compact"
              hide-details
              clearable
              single-line
              class="mb-2 agent-graph-dialog__tool-search"
              :placeholder="$t('settings.agent.searchNodes')"
            />
            <v-expansion-panels
              v-model="paletteOpen"
              multiple
              variant="accordion"
              class="agent-graph-dialog__palette"
            >
              <v-expansion-panel value="system">
                <v-expansion-panel-title>
                  {{ $t('settings.agent.paletteSystem') }}
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-list density="compact">
                    <v-list-item
                      v-for="tool in systemTools"
                      :key="tool.name"
                      :disabled="activatedToolNames.has(tool.name)"
                    >
                      <v-list-item-title>
                        {{ resolveToolUiTitle(tool) }}
                      </v-list-item-title>
                      <v-list-item-subtitle>
                        {{
                          tool.phase === 'write'
                            ? $t('settings.agent.phaseWrite')
                            : $t('settings.agent.phaseRead')
                        }}
                        · {{ resolveToolUiDescription(tool) || tool.name }}
                      </v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="activatedToolNames.has(tool.name) || saving"
                          @click="activateTool(tool)"
                        />
                      </template>
                    </v-list-item>
                  </v-list>
                </v-expansion-panel-text>
              </v-expansion-panel>
              <v-expansion-panel value="control">
                <v-expansion-panel-title>
                  {{ $t('settings.agent.paletteControl') }}
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-list density="compact">
                    <v-list-item v-if="showBranchPalette">
                      <v-list-item-title>
                        {{ $t('settings.agent.branchNode') }}
                      </v-list-item-title>
                      <v-list-item-subtitle>if / else</v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          @click="addBranchNode"
                        />
                      </template>
                    </v-list-item>
                    <v-list-item v-if="showForkPalette">
                      <v-list-item-title>
                        {{ $t('settings.agent.forkNode') }}
                      </v-list-item-title>
                      <v-list-item-subtitle>fan-out</v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          @click="addForkNode"
                        />
                      </template>
                    </v-list-item>
                    <v-list-item v-if="showForkPalette">
                      <v-list-item-title>
                        {{ $t('settings.agent.joinNode') }}
                      </v-list-item-title>
                      <v-list-item-subtitle>fan-in</v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          @click="addJoinNode"
                        />
                      </template>
                    </v-list-item>
                    <v-list-item v-if="showCompositePalette">
                      <v-list-item-title>
                        {{ $t('settings.agent.compositeNode') }}
                      </v-list-item-title>
                      <v-list-item-subtitle>subgraph</v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="saving || localTemplates.length === 0"
                          @click="addCompositeNode()"
                        />
                      </template>
                    </v-list-item>
                    <v-divider
                      v-if="showCompositePalette"
                      class="my-2"
                    />
                    <v-list-subheader v-if="showCompositePalette">
                      {{ $t('settings.agent.templatesSection') }}
                    </v-list-subheader>
                    <v-list-item v-if="showCompositePalette">
                      <v-list-item-title>
                        {{ $t('settings.agent.newTemplate') }}
                      </v-list-item-title>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          @click="addEmptyTemplate"
                        />
                      </template>
                    </v-list-item>
                    <v-list-item v-if="showCompositePalette">
                      <v-list-item-title>
                        {{ $t('settings.agent.importSampleTemplate') }}
                      </v-list-item-title>
                      <template #append>
                        <v-btn
                          icon="mdi-download-outline"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          @click="importSampleTemplate"
                        />
                      </template>
                    </v-list-item>
                    <v-list-item
                      v-for="tpl in localTemplates"
                      v-show="showCompositePalette"
                      :key="`tpl:${tpl.id}`"
                    >
                      <v-list-item-title>
                        {{ tpl.title?.trim() || tpl.id }}
                      </v-list-item-title>
                      <v-list-item-subtitle>{{ tpl.id }}</v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          :title="$t('settings.agent.addTemplateToPipeline')"
                          @click="addCompositeNode(tpl.id)"
                        />
                        <v-btn
                          icon="mdi-pencil-outline"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          :title="$t('settings.agent.editSubgraph')"
                          @click="openDrillDown(tpl.id)"
                        />
                        <v-btn
                          icon="mdi-delete-outline"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          :title="$t('settings.agent.deleteTemplate')"
                          @click="removeTemplate(tpl.id)"
                        />
                      </template>
                    </v-list-item>
                  </v-list>
                </v-expansion-panel-text>
              </v-expansion-panel>
              <v-expansion-panel value="plugin">
                <v-expansion-panel-title>
                  {{ $t('settings.agent.palettePlugin') }}
                </v-expansion-panel-title>
                <v-expansion-panel-text>
                  <v-list density="compact">
                    <v-list-item
                      v-for="node in pluginNodes"
                      :key="`node:${node.pluginId}:${node.type}`"
                    >
                      <v-list-item-title>
                        {{ resolveNodeUiTitle(node) }}
                      </v-list-item-title>
                      <v-list-item-subtitle>
                        {{ $t('settings.agent.pluginNodeBadge') }} ·
                        {{ resolveNodeUiDescription(node) || node.type }}
                      </v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="saving"
                          @click="addPluginNode(node)"
                        />
                      </template>
                    </v-list-item>
                    <v-list-item
                      v-for="tool in pluginTools"
                      :key="`tool:${tool.name}`"
                      :disabled="activatedToolNames.has(tool.name)"
                    >
                      <v-list-item-title>
                        {{ resolveToolUiTitle(tool) }}
                      </v-list-item-title>
                      <v-list-item-subtitle>
                        {{ $t('settings.agent.pluginToolBadge') }} ·
                        {{
                          tool.phase === 'write'
                            ? $t('settings.agent.phaseWrite')
                            : $t('settings.agent.phaseRead')
                        }}
                        · {{ resolveToolUiDescription(tool) || tool.name }}
                      </v-list-item-subtitle>
                      <template #append>
                        <v-btn
                          icon="mdi-plus"
                          size="small"
                          variant="text"
                          :disabled="activatedToolNames.has(tool.name) || saving"
                          @click="activateTool(tool)"
                        />
                      </template>
                    </v-list-item>
                  </v-list>
                </v-expansion-panel-text>
              </v-expansion-panel>
            </v-expansion-panels>
          </aside>
          <div class="agent-graph-dialog__canvas-wrap">
            <AgentFlowCanvas
              v-if="graphEditorOpen"
              ref="editCanvasRef"
              mode="edit"
              :steps="localSteps"
              :edges="localEdges"
              :positions="localPositions"
              :phase-of="phaseOf"
              :label-of="labelOf"
              :disabled="saving"
              @update:graph="onCanvasGraph"
              @edit="openEdit"
              @remove="removeStep"
            />
          </div>
        </div>
      </v-card>
    </v-dialog>

    <v-dialog v-model="resetConfirmOpen" max-width="28rem">
      <v-card>
        <v-card-title>{{ $t('settings.agent.resetDefaultConfirmTitle') }}</v-card-title>
        <v-card-text>{{ $t('settings.agent.resetDefaultConfirmBody') }}</v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="resetConfirmOpen = false">
            {{ $t('settings.agent.cancel') }}
          </v-btn>
          <v-btn color="error" variant="flat" @click="confirmResetDefault">
            {{ $t('settings.agent.resetDefaultConfirm') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog
      :model-value="importConfirmOpen"
      max-width="28rem"
      @update:model-value="(v) => !v && cancelImportGraph()"
    >
      <v-card>
        <v-card-title>{{ $t('settings.agent.importGraphConfirmTitle') }}</v-card-title>
        <v-card-text>
          {{
            $t('settings.agent.importGraphConfirmBody', {
              nodes: pendingImport?.root.nodes.length ?? 0,
              templates: pendingImport?.templates.length ?? 0,
            })
          }}
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="cancelImportGraph">
            {{ $t('settings.agent.cancel') }}
          </v-btn>
          <v-btn color="primary" variant="flat" @click="confirmImportGraph">
            {{ $t('settings.agent.importGraphConfirm') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="editOpen" max-width="32rem">
      <v-card v-if="editDraft">
        <v-card-title>
          {{
            editDraft.kind === 'prose'
              ? $t('settings.agent.editProse')
              : editDraft.kind === 'branch'
                ? $t('settings.agent.editBranch')
                : editDraft.kind === 'fork'
                  ? $t('settings.agent.editFork')
                  : editDraft.kind === 'join'
                    ? $t('settings.agent.editJoin')
                    : editDraft.kind === 'composite'
                      ? $t('settings.agent.editComposite')
                      : editDraft.kind === 'node'
                        ? $t('settings.agent.editPluginNode')
                        : $t('settings.agent.editTool')
          }}
        </v-card-title>
        <v-card-text>
          <v-alert
            v-if="editError"
            type="error"
            density="compact"
            variant="tonal"
            class="mb-3"
          >
            {{ editError }}
          </v-alert>
          <template v-if="editDraft.kind === 'tool'">
            <div class="text-body-2 mb-1">
              {{ editDraft.toolName }}
            </div>
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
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
              v-if="!editUnlimited && editDraft.kind === 'tool'"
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
              rows="4"
              :label="$t('settings.agent.fieldInstruction')"
            />
          </template>
          <template v-else-if="editDraft.kind === 'branch'">
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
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
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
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
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              class="mb-2"
            />
          </template>
          <template v-else-if="editDraft.kind === 'composite'">
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              class="mb-2"
            />
            <v-select
              v-model="editDraft.templateId"
              density="compact"
              :items="
                localTemplates.map((tpl) => ({
                  title: tpl.title?.trim() || tpl.id,
                  value: tpl.id,
                }))
              "
              :label="$t('settings.agent.fieldTemplateId')"
              class="mb-2"
            />
            <v-btn
              variant="tonal"
              color="primary"
              block
              class="mb-1"
              :disabled="!editDraft.templateId"
              @click="
                () => {
                  const tid = editDraft?.kind === 'composite' ? editDraft.templateId : ''
                  editOpen = false
                  if (tid) openDrillDown(tid)
                }
              "
            >
              {{ $t('settings.agent.editSubgraph') }}
            </v-btn>
          </template>
          <template v-else-if="editDraft.kind === 'node'">
            <p class="text-body-2 mb-1">
              {{ editDraft.type }}
              <span class="text-medium-emphasis">
                ({{ editDraft.pluginId }})
              </span>
            </p>
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
            <v-text-field
              v-model="editDraft.title"
              density="compact"
              :label="$t('settings.agent.fieldTitle')"
              class="mb-2"
            />
          </template>
          <template v-else-if="editDraft.kind === 'prose'">
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
            <v-textarea
              v-model="editDraft.instruction"
              density="compact"
              rows="4"
              :label="$t('settings.agent.fieldInstruction')"
            />
          </template>
          <template v-else>
            <p
              v-if="editCatalogDescription"
              class="text-caption text-medium-emphasis mb-3"
            >
              {{ editCatalogDescription }}
            </p>
          </template>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="editOpen = false">
            {{ $t('settings.agent.cancel') }}
          </v-btn>
          <v-btn color="primary" :loading="saving" @click="saveEdit">
            {{ $t('settings.agent.save') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- G3 下钻：编辑 GraphTemplate -->
    <v-dialog
      v-model="drillOpen"
      fullscreen
      transition="dialog-bottom-transition"
      :scrim="true"
    >
      <v-card class="agent-graph-dialog agent-graph-dialog--drill">
        <v-toolbar density="comfortable" color="surface">
          <v-btn icon="mdi-arrow-left" variant="text" @click="closeDrillDown" />
          <v-toolbar-title>
            {{ $t('settings.agent.editSubgraph') }}
            <span class="text-medium-emphasis text-body-2 ms-2">
              {{ drillTitle || drillTemplateId }}
            </span>
          </v-toolbar-title>
          <v-spacer />
          <v-text-field
            v-model="drillTitle"
            density="compact"
            hide-details
            style="max-width: 14rem"
            :label="$t('settings.agent.fieldTitle')"
            class="me-3"
            @change="persistDrillGraph()"
          />
          <v-btn variant="text" @click="closeDrillDown">
            {{ $t('settings.agent.closeGraphEditor') }}
          </v-btn>
        </v-toolbar>
        <div
          v-if="drillError"
          class="agent-graph-dialog__drill-error"
          role="alert"
        >
          <span class="agent-graph-dialog__drill-error-text">{{ drillError }}</span>
          <v-btn
            icon="mdi-close"
            size="x-small"
            variant="text"
            :aria-label="$t('settings.agent.closeGraphEditor')"
            @click="drillError = ''"
          />
        </div>
        <div class="agent-graph-dialog__body">
          <aside class="agent-graph-dialog__tools agent-graph-dialog__tools--drill">
            <v-list density="compact" class="agent-graph-dialog__drill-list">
              <v-list-subheader>
                {{ $t('settings.agent.paletteSystem') }}
              </v-list-subheader>
              <v-list-item
                v-for="tool in systemTools"
                :key="`drill-sys:${tool.name}`"
                :disabled="
                  drillSteps.some(
                    (s) => s.kind === 'tool' && s.toolName === tool.name,
                  )
                "
              >
                <v-list-item-title>
                  {{ resolveToolUiTitle(tool) }}
                </v-list-item-title>
                <template #append>
                  <v-btn
                    icon="mdi-plus"
                    size="small"
                    variant="text"
                    :disabled="
                      saving ||
                      drillSteps.some(
                        (s) => s.kind === 'tool' && s.toolName === tool.name,
                      )
                    "
                    @click="drillActivateTool(tool)"
                  />
                </template>
              </v-list-item>
              <v-list-subheader>
                {{ $t('settings.agent.paletteControl') }}
              </v-list-subheader>
              <v-list-item>
                <v-list-item-title>
                  {{ $t('settings.agent.branchNode') }}
                </v-list-item-title>
                <template #append>
                  <v-btn
                    icon="mdi-plus"
                    size="small"
                    variant="text"
                    :disabled="saving"
                    @click="drillAddBranch"
                  />
                </template>
              </v-list-item>
              <v-list-subheader>
                {{ $t('settings.agent.palettePlugin') }}
              </v-list-subheader>
              <v-list-item
                v-for="node in pluginNodes"
                :key="`drill-node:${node.pluginId}:${node.type}`"
              >
                <v-list-item-title>
                  {{ resolveNodeUiTitle(node) }}
                </v-list-item-title>
                <template #append>
                  <v-btn
                    icon="mdi-plus"
                    size="small"
                    variant="text"
                    :disabled="saving"
                    @click="drillAddPluginNode(node)"
                  />
                </template>
              </v-list-item>
              <v-list-item
                v-for="tool in pluginTools"
                :key="`drill-ptool:${tool.name}`"
                :disabled="
                  drillSteps.some(
                    (s) => s.kind === 'tool' && s.toolName === tool.name,
                  )
                "
              >
                <v-list-item-title>
                  {{ resolveToolUiTitle(tool) }}
                </v-list-item-title>
                <template #append>
                  <v-btn
                    icon="mdi-plus"
                    size="small"
                    variant="text"
                    :disabled="
                      saving ||
                      drillSteps.some(
                        (s) => s.kind === 'tool' && s.toolName === tool.name,
                      )
                    "
                    @click="drillActivateTool(tool)"
                  />
                </template>
              </v-list-item>
            </v-list>
            <p class="agent-graph-dialog__drill-hint">
              {{ $t('settings.agent.templateEditorHint') }}
            </p>
          </aside>
          <div class="agent-graph-dialog__canvas-wrap">
            <AgentFlowCanvas
              v-if="drillOpen"
              ref="drillCanvasRef"
              mode="edit"
              :steps="drillSteps"
              :edges="drillEdges"
              :positions="drillPositions"
              :phase-of="phaseOf"
              :label-of="labelOf"
              :disabled="saving"
              @update:graph="onDrillCanvasGraph"
              @edit="drillOpenEdit"
              @remove="drillRemoveStep"
            />
          </div>
        </div>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.agent-settings__file-input {
  display: none;
}
.agent-graph-dialog {
  width: 100%;
  height: 100%;
  max-height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.agent-graph-dialog > .v-toolbar {
  flex: 0 0 auto;
}
.agent-graph-dialog__drill-error {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0.35rem 0.75rem 0;
  padding: 0.25rem 0.35rem 0.25rem 0.6rem;
  border-radius: 0.35rem;
  background: rgba(var(--v-theme-error), 0.16);
  color: rgb(var(--v-theme-error));
  font-size: 0.8125rem;
  line-height: 1.3;
}
.agent-graph-dialog__drill-error-text {
  flex: 1 1 auto;
  min-width: 0;
}
.agent-graph-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: row;
  gap: 0.5rem;
  padding: 0.5rem 0.75rem 0.75rem;
  box-sizing: border-box;
}
.agent-graph-dialog__tools--drill {
  overflow: hidden;
}
.agent-graph-dialog__tools--drill :deep(.v-list-item) {
  min-height: 2.35rem;
  padding-inline: 0.35rem;
  padding-block: 0.35rem;
  margin-block: 0.15rem;
}
.agent-graph-dialog__tools--drill :deep(.v-list-item-title) {
  font-size: 0.875rem;
  line-height: 1.3;
  white-space: normal;
}
.agent-graph-dialog__tools--drill :deep(.v-list-subheader) {
  min-height: 1.5rem;
  padding: 0.2rem 0.4rem;
  font-size: 0.75rem;
}
.agent-graph-dialog__drill-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0 !important;
}
.agent-graph-dialog__drill-hint {
  flex: 0 0 auto;
  margin: 0.35rem 0 0;
  padding: 0.25rem 0.15rem 0;
  font-size: 0.7rem;
  line-height: 1.25;
  color: rgba(var(--v-theme-on-surface), 0.55);
}
.agent-graph-dialog__tools {
  width: 22.5rem;
  flex: 0 0 22.5rem;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 0.5rem;
  padding: 0.5rem 0.5rem 0.4rem;
  box-sizing: border-box;
}
.agent-graph-dialog__tools > .text-subtitle-2 {
  margin-bottom: 0.25rem !important;
}
.agent-graph-dialog__tools > .text-caption {
  margin-bottom: 0.35rem !important;
  line-height: 1.25;
}
.agent-graph-dialog__tool-search {
  flex: 0 0 auto;
  align-self: stretch;
  width: 100%;
  max-width: 100%;
  margin-bottom: 0.35rem !important;
}
.agent-graph-dialog__tool-search :deep(.v-input__control) {
  height: auto;
  min-height: 0;
}
.agent-graph-dialog__tool-search :deep(.v-field) {
  width: 100%;
  height: auto;
  min-height: 2rem;
}
.agent-graph-dialog__palette {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.agent-graph-dialog__palette :deep(.v-expansion-panel-title) {
  min-height: 2rem;
  padding: 0.35rem 0.5rem;
  font-size: 0.8125rem;
}
.agent-graph-dialog__palette :deep(.v-expansion-panel-text__wrapper) {
  padding: 0.15rem 0.25rem 0.35rem;
}
.agent-graph-dialog__palette :deep(.v-list) {
  padding: 0;
}
.agent-graph-dialog__palette :deep(.v-list-subheader) {
  min-height: 1.5rem;
  padding: 0.2rem 0.4rem;
  font-size: 0.75rem;
}
.agent-graph-dialog__palette :deep(.v-list-item) {
  min-height: 2.35rem;
  padding-inline: 0.35rem;
  padding-block: 0.35rem;
  margin-block: 0.15rem;
}
.agent-graph-dialog__palette :deep(.v-list-item-title) {
  font-size: 0.875rem;
  line-height: 1.3;
  white-space: normal;
}
.agent-graph-dialog__palette :deep(.v-list-item-subtitle) {
  font-size: 0.7rem;
  line-height: 1.2;
  opacity: 0.75;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  white-space: normal;
}
.agent-graph-dialog__palette :deep(.v-list-item__append) {
  margin-inline-start: 0.25rem;
  gap: 0;
}
.agent-graph-dialog__palette :deep(.v-list-item__append .v-btn) {
  width: 1.5rem;
  height: 1.5rem;
}
.agent-graph-dialog__palette :deep(.v-divider) {
  margin-block: 0.25rem !important;
}
.agent-graph-dialog__canvas-wrap {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  height: 100%;
  position: relative;
}
.agent-graph-dialog__canvas-wrap :deep(.agent-flow-canvas) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
</style>

