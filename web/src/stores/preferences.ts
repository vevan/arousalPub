import {
  HISTORY_SETTINGS_DEFAULTS,
  normalizeHistorySettings,
  type HistorySettings,
} from '@/utils/history-settings'
import {
  LOREBOOK_SETTINGS_DEFAULTS,
  normalizeLorebookSettings,
  type LorebookSettings,
} from '@/utils/lorebook-settings'
import {
  EMBEDDING_API_SETTINGS_DEFAULTS,
  normalizeEmbeddingApiSettings,
  normalizeEmbeddingDimensions,
  type EmbeddingApiSettings,
  type EmbeddingProvider,
} from '@/utils/embedding-api-settings'
import {
  cloneMemorySettings,
  MEMORY_SETTINGS_DEFAULTS,
  memorySettingsEqual,
  normalizeMemorySettings,
  type MemorySettings,
} from '@/utils/memory-settings'
import {
  cloneKnowledgeSettings,
  KNOWLEDGE_SETTINGS_DEFAULTS,
  knowledgeSettingsEqual,
  normalizeKnowledgeSettings,
  type KnowledgeSettings,
} from '@/utils/knowledge-settings'
import {
  BUDGET_TRIM_SETTINGS_DEFAULTS,
  budgetTrimSettingsEqual,
  cloneBudgetTrimSettings,
  normalizeBudgetTrimSettings,
  type BudgetTrimSettings,
} from '@/utils/budget-trim-settings'
import {
  CHAT_FONT_SIZE_REM_DEFAULT,
  CHAT_LINE_HEIGHT_DEFAULT,
  COMPOSER_ENTER_MODE_DEFAULT,
  normalizeChatFontSizeRem,
  normalizeChatLineHeight,
  normalizeComposerEnterMode,
  type ComposerEnterMode,
} from '@/utils/chat-display-settings'
import {
  CHUNK_SETTINGS_DEFAULTS,
  normalizeChunkSettings,
  type ChunkSettings,
} from '@/utils/chunk-settings'
import {
  HYBRID_FTS_SETTINGS_DEFAULTS,
  defaultDictVariantForProfile,
  normalizeHybridFtsProfile,
  normalizeHybridFtsDictVariant,
  normalizeHybridFtsSettings,
  profileRequiresDict,
  type HybridFtsDictVariant,
  type HybridFtsProfile,
  type HybridFtsSettings,
} from '@/utils/hybrid-fts-settings'
import {
  DEFAULT_AUTHORS_NOTE_TEMPLATE,
  normalizeDefaultAuthorsNoteTemplate,
  type DefaultAuthorsNoteTemplate,
} from '@/utils/authors-note-settings'
import {
  clonePostUserInjectionOrderHostPolicy,
  normalizePostUserInjectionOrderHostPolicy,
  postUserInjectionOrderHostPolicyEqual,
  type PostUserInjectionOrderHostPolicy,
} from '@/utils/post-user-injection-order'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useApiKeysStore } from '@/stores/apiKeys'

export const CHAT_PROMPT_WRITE_STORAGE_KEY = 'arousal-chat-write-prompt-snapshot'
export const PROMPT_DEBUG_MAX_STORED_KEY = 'arousal-chat-prompt-debug-max-stored'
export const LOREBOOK_RECURSIVE_STORAGE_KEY = 'arousal-lorebook-recursive-enabled'
export const LOREBOOK_DEPTH_STORAGE_KEY = 'arousal-lorebook-max-recursion-depth'
export const LOREBOOK_VECTOR_ENABLED_STORAGE_KEY = 'arousal-lorebook-vector-enabled'
export const LOREBOOK_VECTOR_TOPK_STORAGE_KEY = 'arousal-lorebook-vector-topk'
export const LOREBOOK_KEYWORD_TOPK_STORAGE_KEY = 'arousal-lorebook-keyword-topk'
export const HISTORY_LIMIT_STORAGE_KEY = 'arousal-history-limit-enabled'
export const HISTORY_MAX_TURNS_STORAGE_KEY = 'arousal-history-max-turns'
export const MEMORY_ENABLED_STORAGE_KEY = 'arousal-memory-enabled'
export const MEMORY_TOPK_STORAGE_KEY = 'arousal-memory-topk'
export const KNOWLEDGE_ENABLED_STORAGE_KEY = 'arousal-knowledge-enabled'
export const KNOWLEDGE_TOPK_STORAGE_KEY = 'arousal-knowledge-topk'
export const KNOWLEDGE_CHUNK_SIZE_STORAGE_KEY = 'arousal-knowledge-chunk-size'
export const KNOWLEDGE_CHUNK_OVERLAP_STORAGE_KEY = 'arousal-knowledge-chunk-overlap'
export const EMBEDDING_BASE_URL_STORAGE_KEY = 'arousal-embedding-base-url'
export const EMBEDDING_API_KEY_STORAGE_KEY = 'arousal-embedding-api-key'
export const EMBEDDING_API_KEY_ID_STORAGE_KEY = 'arousal-embedding-api-key-id'
export const EMBEDDING_MODEL_STORAGE_KEY = 'arousal-embedding-model'
export const EMBEDDING_DIMENSIONS_STORAGE_KEY = 'arousal-embedding-dimensions'
export const CHAT_FONT_SIZE_REM_STORAGE_KEY = 'arousal-chat-font-size-rem'
export const CHAT_LINE_HEIGHT_STORAGE_KEY = 'arousal-chat-line-height'
export const COMPOSER_ENTER_MODE_STORAGE_KEY = 'arousal-composer-enter-mode'
export const CHUNK_TURNS_PER_FILE_STORAGE_KEY = 'arousal-chunk-turns-per-file'
export const HYBRID_FTS_PROFILE_STORAGE_KEY = 'arousal-hybrid-fts-profile'
export const HYBRID_FTS_DICT_VARIANT_STORAGE_KEY = 'arousal-hybrid-fts-dict-variant'

const DEFAULT_PROMPT_MAX_STORED = 10

function readStoredWriteChatPrompt(): boolean {
  try {
    const raw = localStorage.getItem(CHAT_PROMPT_WRITE_STORAGE_KEY)
    if (raw === '0' || raw === 'false') return false
    if (raw === '1' || raw === 'true') return true
  } catch {
    /* ignore */
  }
  return true
}

function clampPromptMaxStored(n: number): number {
  const x = Math.floor(Number(n))
  if (!Number.isFinite(x)) return DEFAULT_PROMPT_MAX_STORED
  return Math.min(200, Math.max(1, x))
}

function readStoredPromptMaxStored(): number {
  try {
    const raw = localStorage.getItem(PROMPT_DEBUG_MAX_STORED_KEY)
    if (raw == null || raw === '') return DEFAULT_PROMPT_MAX_STORED
    return clampPromptMaxStored(Number.parseInt(raw, 10))
  } catch {
    return DEFAULT_PROMPT_MAX_STORED
  }
}

function readStoredLoreRecursive(): boolean {
  try {
    const raw = localStorage.getItem(LOREBOOK_RECURSIVE_STORAGE_KEY)
    if (raw === '1' || raw === 'true') return true
    if (raw === '0' || raw === 'false') return false
  } catch {
    /* ignore */
  }
  return LOREBOOK_SETTINGS_DEFAULTS.recursiveEnabled
}

function readStoredLoreDepth(): number {
  try {
    const raw = localStorage.getItem(LOREBOOK_DEPTH_STORAGE_KEY)
    if (raw == null || raw === '') return LOREBOOK_SETTINGS_DEFAULTS.maxRecursionDepth
    return normalizeLorebookSettings({
      recursiveEnabled: true,
      maxRecursionDepth: Number.parseInt(raw, 10),
    }).maxRecursionDepth
  } catch {
    return LOREBOOK_SETTINGS_DEFAULTS.maxRecursionDepth
  }
}

function readStoredLoreVectorEnabled(): boolean {
  try {
    const raw = localStorage.getItem(LOREBOOK_VECTOR_ENABLED_STORAGE_KEY)
    if (raw === '1' || raw === 'true') return true
    if (raw === '0' || raw === 'false') return false
  } catch {
    /* ignore */
  }
  return LOREBOOK_SETTINGS_DEFAULTS.vectorEnabled
}

function readStoredLoreVectorTopK(): number {
  try {
    const raw = localStorage.getItem(LOREBOOK_VECTOR_TOPK_STORAGE_KEY)
    if (raw == null || raw === '') return LOREBOOK_SETTINGS_DEFAULTS.vectorTopK
    return normalizeLorebookSettings({
      vectorEnabled: true,
      vectorTopK: Number.parseInt(raw, 10),
    }).vectorTopK
  } catch {
    return LOREBOOK_SETTINGS_DEFAULTS.vectorTopK
  }
}

function readStoredLoreKeywordTopK(): number {
  try {
    const raw = localStorage.getItem(LOREBOOK_KEYWORD_TOPK_STORAGE_KEY)
    if (raw == null || raw === '') return LOREBOOK_SETTINGS_DEFAULTS.keywordTopK
    return normalizeLorebookSettings({
      keywordTopK: Number.parseInt(raw, 10),
    }).keywordTopK
  } catch {
    return LOREBOOK_SETTINGS_DEFAULTS.keywordTopK
  }
}

function readStoredHistoryLimitEnabled(): boolean {
  try {
    const raw = localStorage.getItem(HISTORY_LIMIT_STORAGE_KEY)
    if (raw === '1' || raw === 'true') return true
    if (raw === '0' || raw === 'false') return false
  } catch {
    /* ignore */
  }
  return HISTORY_SETTINGS_DEFAULTS.limitEnabled
}

function readStoredHistoryMaxTurns(): number {
  try {
    const raw = localStorage.getItem(HISTORY_MAX_TURNS_STORAGE_KEY)
    if (raw == null || raw === '') return HISTORY_SETTINGS_DEFAULTS.maxTurns
    return normalizeHistorySettings({
      limitEnabled: true,
      maxTurns: Number.parseInt(raw, 10),
    }).maxTurns
  } catch {
    return HISTORY_SETTINGS_DEFAULTS.maxTurns
  }
}

function readStoredMemoryEnabled(): boolean {
  try {
    const raw = localStorage.getItem(MEMORY_ENABLED_STORAGE_KEY)
    if (raw === '1' || raw === 'true') return true
    if (raw === '0' || raw === 'false') return false
  } catch {
    /* ignore */
  }
  return MEMORY_SETTINGS_DEFAULTS.memoryEnabled
}

function readStoredMemoryTopK(): number {
  try {
    const raw = localStorage.getItem(MEMORY_TOPK_STORAGE_KEY)
    if (raw == null || raw === '') return MEMORY_SETTINGS_DEFAULTS.memoryTopK
    return normalizeMemorySettings({
      memoryEnabled: true,
      memoryTopK: Number.parseInt(raw, 10),
    }).memoryTopK
  } catch {
    return MEMORY_SETTINGS_DEFAULTS.memoryTopK
  }
}

function readStoredKnowledgeEnabled(): boolean {
  try {
    const raw = localStorage.getItem(KNOWLEDGE_ENABLED_STORAGE_KEY)
    if (raw === '1' || raw === 'true') return true
    if (raw === '0' || raw === 'false') return false
  } catch {
    /* ignore */
  }
  return KNOWLEDGE_SETTINGS_DEFAULTS.enabled
}

function readStoredKnowledgeTopK(): number {
  try {
    const raw = localStorage.getItem(KNOWLEDGE_TOPK_STORAGE_KEY)
    if (raw == null || raw === '') return KNOWLEDGE_SETTINGS_DEFAULTS.topK
    return normalizeKnowledgeSettings({
      topK: Number.parseInt(raw, 10),
    }).topK
  } catch {
    return KNOWLEDGE_SETTINGS_DEFAULTS.topK
  }
}

function readStoredKnowledgeChunkSize(): number {
  try {
    const raw = localStorage.getItem(KNOWLEDGE_CHUNK_SIZE_STORAGE_KEY)
    if (raw == null || raw === '') return KNOWLEDGE_SETTINGS_DEFAULTS.chunkSizeChars
    return normalizeKnowledgeSettings({
      chunkSizeChars: Number.parseInt(raw, 10),
    }).chunkSizeChars
  } catch {
    return KNOWLEDGE_SETTINGS_DEFAULTS.chunkSizeChars
  }
}

function readStoredKnowledgeChunkOverlap(): number {
  try {
    const raw = localStorage.getItem(KNOWLEDGE_CHUNK_OVERLAP_STORAGE_KEY)
    if (raw == null || raw === '') {
      return KNOWLEDGE_SETTINGS_DEFAULTS.chunkOverlapChars
    }
    return normalizeKnowledgeSettings({
      chunkOverlapChars: Number.parseInt(raw, 10),
    }).chunkOverlapChars
  } catch {
    return KNOWLEDGE_SETTINGS_DEFAULTS.chunkOverlapChars
  }
}

function readStoredHybridFtsProfile(): HybridFtsProfile {
  try {
    const raw = localStorage.getItem(HYBRID_FTS_PROFILE_STORAGE_KEY)
    if (raw?.trim()) {
      return normalizeHybridFtsProfile(raw.trim())
    }
  } catch {
    /* ignore */
  }
  return HYBRID_FTS_SETTINGS_DEFAULTS.profile
}

function readStoredHybridFtsDictVariant(
  profile: HybridFtsProfile,
): HybridFtsDictVariant | null {
  if (!profileRequiresDict(profile)) return null
  try {
    const raw = localStorage.getItem(HYBRID_FTS_DICT_VARIANT_STORAGE_KEY)
    if (raw?.trim()) {
      return normalizeHybridFtsDictVariant(raw.trim(), profile)
    }
  } catch {
    /* ignore */
  }
  return defaultDictVariantForProfile(profile)
}

function readStoredEmbeddingBaseUrl(): string {
  try {
    const raw = localStorage.getItem(EMBEDDING_BASE_URL_STORAGE_KEY)
    if (raw?.trim()) return raw.trim()
  } catch {
    /* ignore */
  }
  return EMBEDDING_API_SETTINGS_DEFAULTS.baseUrl
}

function readStoredEmbeddingApiKeyId(): string | null {
  try {
    const raw = localStorage.getItem(EMBEDDING_API_KEY_ID_STORAGE_KEY)
    if (raw?.trim()) return raw.trim()
  } catch {
    /* ignore */
  }
  return null
}

function readStoredEmbeddingModel(): string {
  try {
    const raw = localStorage.getItem(EMBEDDING_MODEL_STORAGE_KEY)
    if (raw?.trim()) return raw.trim()
  } catch {
    /* ignore */
  }
  return EMBEDDING_API_SETTINGS_DEFAULTS.embeddingModel
}

function readStoredEmbeddingDimensions(): number | null {
  try {
    const raw = localStorage.getItem(EMBEDDING_DIMENSIONS_STORAGE_KEY)
    if (raw == null || raw === '') return null
    return normalizeEmbeddingDimensions(Number.parseInt(raw, 10))
  } catch {
    return null
  }
}

function readStoredChatFontSizeRem(): number {
  try {
    const raw = localStorage.getItem(CHAT_FONT_SIZE_REM_STORAGE_KEY)
    if (raw == null || raw === '') return CHAT_FONT_SIZE_REM_DEFAULT
    return normalizeChatFontSizeRem(Number.parseFloat(raw))
  } catch {
    return CHAT_FONT_SIZE_REM_DEFAULT
  }
}

function readStoredChatLineHeight(): number {
  try {
    const raw = localStorage.getItem(CHAT_LINE_HEIGHT_STORAGE_KEY)
    if (raw == null || raw === '') return CHAT_LINE_HEIGHT_DEFAULT
    return normalizeChatLineHeight(Number.parseFloat(raw))
  } catch {
    return CHAT_LINE_HEIGHT_DEFAULT
  }
}

function readStoredComposerEnterMode(): ComposerEnterMode {
  try {
    const raw = localStorage.getItem(COMPOSER_ENTER_MODE_STORAGE_KEY)
    if (raw == null || raw === '') return COMPOSER_ENTER_MODE_DEFAULT
    return normalizeComposerEnterMode(raw)
  } catch {
    return COMPOSER_ENTER_MODE_DEFAULT
  }
}

function readStoredChunkTurnsPerFile(): number {
  try {
    const raw = localStorage.getItem(CHUNK_TURNS_PER_FILE_STORAGE_KEY)
    if (raw == null || raw === '') return CHUNK_SETTINGS_DEFAULTS.turnsPerFile
    return normalizeChunkSettings({
      turnsPerFile: Number.parseInt(raw, 10),
    }).turnsPerFile
  } catch {
    return CHUNK_SETTINGS_DEFAULTS.turnsPerFile
  }
}

function persistChunkLocal(turnsPerFile: number) {
  try {
    localStorage.setItem(CHUNK_TURNS_PER_FILE_STORAGE_KEY, String(turnsPerFile))
  } catch {
    /* ignore */
  }
}

/** 应用偏好（与连接配置分离） */
export const usePreferencesStore = defineStore('preferences', () => {
  const writeChatPromptSnapshot = ref(readStoredWriteChatPrompt())
  const promptDebugMaxStored = ref(readStoredPromptMaxStored())
  const lorebookRecursiveEnabled = ref(readStoredLoreRecursive())
  const lorebookMaxRecursionDepth = ref(readStoredLoreDepth())
  const lorebookVectorEnabled = ref(readStoredLoreVectorEnabled())
  const lorebookVectorTopK = ref(readStoredLoreVectorTopK())
  const lorebookKeywordTopK = ref(readStoredLoreKeywordTopK())
  const historyLimitEnabled = ref(readStoredHistoryLimitEnabled())
  const historyMaxTurns = ref(readStoredHistoryMaxTurns())
  const memoryEnabled = ref(readStoredMemoryEnabled())
  const memoryTopK = ref(readStoredMemoryTopK())
  const memoryStripPluginBlocks = ref(MEMORY_SETTINGS_DEFAULTS.stripPluginBlocks)
  const memoryStripBlockTags = ref<string[]>([...MEMORY_SETTINGS_DEFAULTS.stripBlockTags])
  const memoryRecallFuseLastAssistant = ref(
    MEMORY_SETTINGS_DEFAULTS.recallFuseLastAssistant,
  )
  const memoryRecallUserWeight = ref(MEMORY_SETTINGS_DEFAULTS.recallUserWeight)
  const knowledgeEnabled = ref(readStoredKnowledgeEnabled())
  const knowledgeTopK = ref(readStoredKnowledgeTopK())
  const knowledgeChunkSizeChars = ref(readStoredKnowledgeChunkSize())
  const knowledgeChunkOverlapChars = ref(readStoredKnowledgeChunkOverlap())
  const hybridFtsProfile = ref<HybridFtsProfile>(readStoredHybridFtsProfile())
  const hybridFtsDictVariant = ref<HybridFtsDictVariant | null>(
    readStoredHybridFtsDictVariant(hybridFtsProfile.value),
  )
  const budgetTrimSettings = ref<BudgetTrimSettings>(
    cloneBudgetTrimSettings(BUDGET_TRIM_SETTINGS_DEFAULTS),
  )
  const embeddingProvider = ref<EmbeddingProvider>(
    EMBEDDING_API_SETTINGS_DEFAULTS.provider,
  )
  const embeddingBaseUrl = ref(readStoredEmbeddingBaseUrl())
  const embeddingApiKey = ref('')
  const embeddingKeyConfigured = ref(false)
  const embeddingLoadedApiKeyId = ref<string | null>(null)
  const embeddingApiKeyDirty = ref(false)
  const embeddingApiKeyId = ref<string | null>(readStoredEmbeddingApiKeyId())
  const embeddingUseApiKeyAuth = ref(true)
  const embeddingModel = ref(readStoredEmbeddingModel())
  const embeddingDimensions = ref<number | null>(readStoredEmbeddingDimensions())
  const chatFontSizeRem = ref(readStoredChatFontSizeRem())
  const chatLineHeight = ref(readStoredChatLineHeight())
  const composerEnterMode = ref(readStoredComposerEnterMode())
  const chunkTurnsPerFile = ref(readStoredChunkTurnsPerFile())
  const defaultAuthorsNote = ref<DefaultAuthorsNoteTemplate>({
    ...DEFAULT_AUTHORS_NOTE_TEMPLATE,
  })
  const postUserInjectionOrderHostPolicy = ref<PostUserInjectionOrderHostPolicy>(
    normalizePostUserInjectionOrderHostPolicy(undefined),
  )
  const userPreferencesLoaded = ref(false)
  let lorebookPatchInFlight = false
  let historyPatchInFlight = false
  let memoryPatchInFlight = false
  let knowledgePatchInFlight = false
  let hybridFtsPatchInFlight = false
  let budgetTrimPatchInFlight = false
  let embeddingPatchInFlight = false
  let chunkPatchInFlight = false
  let defaultAuthorsNotePatchInFlight = false
  let postUserInjectionOrderPatchInFlight = false
  let budgetTrimLastSynced = cloneBudgetTrimSettings(
    budgetTrimSettings.value,
  )
  let postUserInjectionOrderLastSynced = clonePostUserInjectionOrderHostPolicy(
    postUserInjectionOrderHostPolicy.value,
  )
  let memoryLastSynced = cloneMemorySettings(
    normalizeMemorySettings({
      memoryEnabled: memoryEnabled.value,
      memoryTopK: memoryTopK.value,
      stripPluginBlocks: memoryStripPluginBlocks.value,
      stripBlockTags: memoryStripBlockTags.value,
      recallFuseLastAssistant: memoryRecallFuseLastAssistant.value,
      recallUserWeight: memoryRecallUserWeight.value,
    }),
  )
  let knowledgeLastSynced = cloneKnowledgeSettings(
    normalizeKnowledgeSettings({
      enabled: knowledgeEnabled.value,
      topK: knowledgeTopK.value,
      chunkSizeChars: knowledgeChunkSizeChars.value,
      chunkOverlapChars: knowledgeChunkOverlapChars.value,
    }),
  )
  const PREF_PATCH_DEBOUNCE_MS = 400
  const prefPatchTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let embeddingLastSyncedPatch = ''
  let embeddingPatchTimer: ReturnType<typeof setTimeout> | null = null

  function schedulePrefPatch(key: string, fn: () => void | Promise<void>) {
    const existing = prefPatchTimers.get(key)
    if (existing) clearTimeout(existing)
    prefPatchTimers.set(
      key,
      setTimeout(() => {
        prefPatchTimers.delete(key)
        void fn()
      }, PREF_PATCH_DEBOUNCE_MS),
    )
  }

  function buildEmbeddingServerPatch(): Partial<EmbeddingApiSettings> {
    const n = normalizeEmbeddingApiSettings({
      provider: embeddingProvider.value,
      baseUrl: embeddingBaseUrl.value,
      apiKey: embeddingApiKey.value,
      apiKeyId: embeddingApiKeyId.value,
      useApiKeyAuth: embeddingUseApiKeyAuth.value,
      embeddingModel: embeddingModel.value,
      embeddingDimensions: embeddingDimensions.value,
    })
    const patch: Partial<EmbeddingApiSettings> = {
      provider: n.provider,
      baseUrl: n.baseUrl,
      apiKeyId: embeddingApiKeyId.value,
      useApiKeyAuth: embeddingUseApiKeyAuth.value,
      embeddingModel: n.embeddingModel,
      embeddingDimensions: n.embeddingDimensions,
    }
    if (
      embeddingUseApiKeyAuth.value &&
      embeddingApiKeyDirty.value &&
      !embeddingApiKeyId.value
    ) {
      patch.apiKey = embeddingApiKey.value
    }
    return patch
  }

  async function flushEmbeddingToServer(): Promise<void> {
    if (!userPreferencesLoaded.value || embeddingPatchInFlight) return
    const n = normalizeEmbeddingApiSettings({
      provider: embeddingProvider.value,
      baseUrl: embeddingBaseUrl.value,
      apiKey: embeddingApiKey.value,
      apiKeyId: embeddingApiKeyId.value,
      useApiKeyAuth: embeddingUseApiKeyAuth.value,
      embeddingModel: embeddingModel.value,
      embeddingDimensions: embeddingDimensions.value,
    })
    if (n.embeddingDimensions !== embeddingDimensions.value) {
      embeddingDimensions.value = n.embeddingDimensions
      return
    }
    if (
      n.provider === 'openai_compatible' &&
      embeddingUseApiKeyAuth.value &&
      !isEmbeddingKeyConfigured.value
    ) {
      return
    }
    const patch = buildEmbeddingServerPatch()
    const snap = JSON.stringify(patch)
    if (snap === embeddingLastSyncedPatch) return
    persistEmbeddingLocal()
    embeddingPatchInFlight = true
    try {
      await patchGlobalEmbeddingApiToServer(patch)
      embeddingLastSyncedPatch = snap
      if (embeddingApiKeyDirty.value) {
        if (embeddingUseApiKeyAuth.value) {
          embeddingKeyConfigured.value = embeddingApiKey.value.trim().length > 0
        }
        embeddingApiKey.value = ''
        embeddingApiKeyDirty.value = false
      }
    } catch {
      /* 设置页可重试 */
    } finally {
      embeddingPatchInFlight = false
    }
  }

  function scheduleEmbeddingPatch() {
    if (embeddingPatchTimer) clearTimeout(embeddingPatchTimer)
    embeddingPatchTimer = setTimeout(() => {
      embeddingPatchTimer = null
      void flushEmbeddingToServer()
    }, PREF_PATCH_DEBOUNCE_MS)
  }

  function syncEmbeddingLastSyncedPatch(): void {
    embeddingLastSyncedPatch = JSON.stringify(buildEmbeddingServerPatch())
  }

  function applyBudgetTrimLocal(
    next: BudgetTrimSettings,
    markSynced: boolean,
  ): void {
    const n = normalizeBudgetTrimSettings(next)
    budgetTrimPatchInFlight = true
    budgetTrimSettings.value = cloneBudgetTrimSettings(n)
    if (markSynced) {
      budgetTrimLastSynced = cloneBudgetTrimSettings(n)
    }
    budgetTrimPatchInFlight = false
  }

  function applyPostUserInjectionOrderLocal(
    next: PostUserInjectionOrderHostPolicy,
    markSynced: boolean,
  ): void {
    const n = normalizePostUserInjectionOrderHostPolicy(next)
    postUserInjectionOrderPatchInFlight = true
    postUserInjectionOrderHostPolicy.value =
      clonePostUserInjectionOrderHostPolicy(n)
    if (markSynced) {
      postUserInjectionOrderLastSynced =
        clonePostUserInjectionOrderHostPolicy(n)
    }
    postUserInjectionOrderPatchInFlight = false
  }

  function resetPostUserInjectionOrderHostPolicy(): void {
    applyPostUserInjectionOrderLocal(
      normalizePostUserInjectionOrderHostPolicy(undefined),
      false,
    )
  }

  watch(
    writeChatPromptSnapshot,
    (v) => {
      try {
        localStorage.setItem(CHAT_PROMPT_WRITE_STORAGE_KEY, v ? '1' : '0')
      } catch {
        /* ignore */
      }
    },
    { flush: 'post' },
  )

  watch(
    promptDebugMaxStored,
    (v) => {
      const c = clampPromptMaxStored(v)
      if (c !== v) {
        promptDebugMaxStored.value = c
        return
      }
      try {
        localStorage.setItem(PROMPT_DEBUG_MAX_STORED_KEY, String(c))
      } catch {
        /* ignore */
      }
    },
    { flush: 'post' },
  )

  watch(
    chatFontSizeRem,
    (v) => {
      const n = normalizeChatFontSizeRem(v)
      if (n !== v) {
        chatFontSizeRem.value = n
        return
      }
      try {
        localStorage.setItem(CHAT_FONT_SIZE_REM_STORAGE_KEY, String(n))
      } catch {
        /* ignore */
      }
    },
    { flush: 'post' },
  )

  watch(
    chatLineHeight,
    (v) => {
      const n = normalizeChatLineHeight(v)
      if (Math.abs(n - v) > 1e-6) {
        chatLineHeight.value = n
        return
      }
      try {
        localStorage.setItem(CHAT_LINE_HEIGHT_STORAGE_KEY, String(n))
      } catch {
        /* ignore */
      }
    },
    { flush: 'post' },
  )

  watch(
    composerEnterMode,
    (v) => {
      const mode = normalizeComposerEnterMode(v)
      if (mode !== v) {
        composerEnterMode.value = mode
        return
      }
      try {
        localStorage.setItem(COMPOSER_ENTER_MODE_STORAGE_KEY, mode)
      } catch {
        /* ignore */
      }
    },
    { flush: 'post' },
  )

  function persistLorebookLocal() {
    try {
      localStorage.setItem(
        LOREBOOK_RECURSIVE_STORAGE_KEY,
        lorebookRecursiveEnabled.value ? '1' : '0',
      )
      localStorage.setItem(
        LOREBOOK_DEPTH_STORAGE_KEY,
        String(lorebookMaxRecursionDepth.value),
      )
      localStorage.setItem(
        LOREBOOK_VECTOR_ENABLED_STORAGE_KEY,
        lorebookVectorEnabled.value ? '1' : '0',
      )
      localStorage.setItem(
        LOREBOOK_VECTOR_TOPK_STORAGE_KEY,
        String(lorebookVectorTopK.value),
      )
      localStorage.setItem(
        LOREBOOK_KEYWORD_TOPK_STORAGE_KEY,
        String(lorebookKeywordTopK.value),
      )
    } catch {
      /* ignore */
    }
  }

  function persistHistoryLocal() {
    try {
      localStorage.setItem(
        HISTORY_LIMIT_STORAGE_KEY,
        historyLimitEnabled.value ? '1' : '0',
      )
      localStorage.setItem(HISTORY_MAX_TURNS_STORAGE_KEY, String(historyMaxTurns.value))
    } catch {
      /* ignore */
    }
  }

  async function patchGlobalLorebookToServer(
    patch: Partial<LorebookSettings>,
  ): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lorebook: patch }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as { lorebook?: Partial<LorebookSettings> }
    if (j.lorebook) {
      const n = normalizeLorebookSettings(j.lorebook)
      lorebookRecursiveEnabled.value = n.recursiveEnabled
      lorebookMaxRecursionDepth.value = n.maxRecursionDepth
      lorebookVectorEnabled.value = n.vectorEnabled
      lorebookVectorTopK.value = n.vectorTopK
      lorebookKeywordTopK.value = n.keywordTopK
      persistLorebookLocal()
    }
  }

  function applyMemorySettingsFromNormalized(mem: MemorySettings) {
    memoryEnabled.value = mem.memoryEnabled
    memoryTopK.value = mem.memoryTopK
    memoryStripPluginBlocks.value = mem.stripPluginBlocks
    const tags = mem.stripBlockTags
    if (
      memoryStripBlockTags.value.length !== tags.length ||
      memoryStripBlockTags.value.some((t, i) => t !== tags[i])
    ) {
      memoryStripBlockTags.value = [...tags]
    }
    memoryRecallFuseLastAssistant.value = mem.recallFuseLastAssistant
    memoryRecallUserWeight.value = mem.recallUserWeight
  }

  function buildMemoryPatchPayload(): MemorySettings {
    return normalizeMemorySettings({
      memoryEnabled: memoryEnabled.value,
      memoryTopK: memoryTopK.value,
      stripPluginBlocks: memoryStripPluginBlocks.value,
      stripBlockTags: memoryStripBlockTags.value,
      recallFuseLastAssistant: memoryRecallFuseLastAssistant.value,
      recallUserWeight: memoryRecallUserWeight.value,
    })
  }

  function persistMemoryLocal() {
    try {
      localStorage.setItem(MEMORY_ENABLED_STORAGE_KEY, memoryEnabled.value ? '1' : '0')
      localStorage.setItem(MEMORY_TOPK_STORAGE_KEY, String(memoryTopK.value))
    } catch {
      /* ignore */
    }
  }

  function applyKnowledgeSettingsFromNormalized(k: KnowledgeSettings) {
    knowledgeEnabled.value = k.enabled
    knowledgeTopK.value = k.topK
    knowledgeChunkSizeChars.value = k.chunkSizeChars
    knowledgeChunkOverlapChars.value = k.chunkOverlapChars
  }

  function buildKnowledgePatchPayload(): KnowledgeSettings {
    return normalizeKnowledgeSettings({
      enabled: knowledgeEnabled.value,
      topK: knowledgeTopK.value,
      chunkSizeChars: knowledgeChunkSizeChars.value,
      chunkOverlapChars: knowledgeChunkOverlapChars.value,
    })
  }

  function persistKnowledgeLocal() {
    try {
      localStorage.setItem(
        KNOWLEDGE_ENABLED_STORAGE_KEY,
        knowledgeEnabled.value ? '1' : '0',
      )
      localStorage.setItem(KNOWLEDGE_TOPK_STORAGE_KEY, String(knowledgeTopK.value))
      localStorage.setItem(
        KNOWLEDGE_CHUNK_SIZE_STORAGE_KEY,
        String(knowledgeChunkSizeChars.value),
      )
      localStorage.setItem(
        KNOWLEDGE_CHUNK_OVERLAP_STORAGE_KEY,
        String(knowledgeChunkOverlapChars.value),
      )
    } catch {
      /* ignore */
    }
  }

  function persistHybridFtsLocal() {
    try {
      localStorage.setItem(HYBRID_FTS_PROFILE_STORAGE_KEY, hybridFtsProfile.value)
      if (hybridFtsDictVariant.value) {
        localStorage.setItem(
          HYBRID_FTS_DICT_VARIANT_STORAGE_KEY,
          hybridFtsDictVariant.value,
        )
      } else {
        localStorage.removeItem(HYBRID_FTS_DICT_VARIANT_STORAGE_KEY)
      }
    } catch {
      /* ignore */
    }
  }

  function persistEmbeddingLocal() {
    try {
      localStorage.setItem(EMBEDDING_BASE_URL_STORAGE_KEY, embeddingBaseUrl.value)
      localStorage.removeItem(EMBEDDING_API_KEY_STORAGE_KEY)
      if (embeddingApiKeyId.value) {
        localStorage.setItem(EMBEDDING_API_KEY_ID_STORAGE_KEY, embeddingApiKeyId.value)
      } else {
        localStorage.removeItem(EMBEDDING_API_KEY_ID_STORAGE_KEY)
      }
      localStorage.setItem(EMBEDDING_MODEL_STORAGE_KEY, embeddingModel.value)
      if (embeddingDimensions.value == null) {
        localStorage.removeItem(EMBEDDING_DIMENSIONS_STORAGE_KEY)
      } else {
        localStorage.setItem(
          EMBEDDING_DIMENSIONS_STORAGE_KEY,
          String(embeddingDimensions.value),
        )
      }
    } catch {
      /* ignore */
    }
  }

  function applyEmbeddingFromServer(raw?: Partial<EmbeddingApiSettings> & { keyConfigured?: boolean }) {
    const n = normalizeEmbeddingApiSettings(raw)
    embeddingProvider.value = n.provider
    embeddingBaseUrl.value = n.baseUrl
    embeddingApiKey.value = ''
    embeddingApiKeyDirty.value = false
    embeddingKeyConfigured.value = Boolean(raw?.keyConfigured)
    embeddingApiKeyId.value = n.apiKeyId ?? null
    embeddingLoadedApiKeyId.value = n.apiKeyId ?? null
    embeddingUseApiKeyAuth.value = n.useApiKeyAuth !== false
    embeddingModel.value = n.embeddingModel
    embeddingDimensions.value = n.embeddingDimensions
    persistEmbeddingLocal()
  }

  async function patchGlobalEmbeddingApiToServer(
    patch: Partial<EmbeddingApiSettings>,
  ): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeddingApi: patch }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as { embeddingApi?: Partial<EmbeddingApiSettings> }
    if (j.embeddingApi) {
      embeddingPatchInFlight = true
      applyEmbeddingFromServer(j.embeddingApi)
      embeddingPatchInFlight = false
    }
  }

  async function patchGlobalDefaultAuthorsNoteToServer(
    patch: Partial<DefaultAuthorsNoteTemplate>,
  ): Promise<void> {
    defaultAuthorsNotePatchInFlight = true
    try {
      const res = await fetch('/api/user-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultAuthorsNote: patch }),
      })
      if (!res.ok) {
        const txt = await res.text()
        throw new Error(txt.slice(0, 200))
      }
      const j = (await res.json()) as {
        defaultAuthorsNote?: Partial<DefaultAuthorsNoteTemplate>
      }
      if (j.defaultAuthorsNote) {
        defaultAuthorsNote.value = normalizeDefaultAuthorsNoteTemplate(
          j.defaultAuthorsNote,
        )
      }
    } finally {
      defaultAuthorsNotePatchInFlight = false
    }
  }

  async function patchGlobalMemoryToServer(
    patch: Partial<MemorySettings>,
  ): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memory: patch }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as { memory?: Partial<MemorySettings> }
    if (j.memory) {
      const n = normalizeMemorySettings(j.memory)
      memoryLastSynced = cloneMemorySettings(n)
      const local = buildMemoryPatchPayload()
      if (!memorySettingsEqual(n, local)) {
        memoryPatchInFlight = true
        try {
          applyMemorySettingsFromNormalized(n)
        } finally {
          memoryPatchInFlight = false
        }
      }
      persistMemoryLocal()
    }
  }

  async function patchGlobalKnowledgeToServer(
    patch: Partial<KnowledgeSettings>,
  ): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ knowledge: patch }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as { knowledge?: Partial<KnowledgeSettings> }
    if (j.knowledge) {
      const n = normalizeKnowledgeSettings(j.knowledge)
      knowledgeLastSynced = cloneKnowledgeSettings(n)
      const local = buildKnowledgePatchPayload()
      if (!knowledgeSettingsEqual(n, local)) {
        knowledgePatchInFlight = true
        try {
          applyKnowledgeSettingsFromNormalized(n)
        } finally {
          knowledgePatchInFlight = false
        }
      }
      persistKnowledgeLocal()
    }
  }

  async function patchGlobalHybridFtsToServer(
    patch: Partial<HybridFtsSettings>,
  ): Promise<void> {
    hybridFtsPatchInFlight = true
    try {
      const res = await fetch('/api/user-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hybridFts: patch }),
      })
      if (!res.ok) {
        const txt = await res.text()
        throw new Error(txt.slice(0, 200))
      }
      const j = (await res.json()) as { hybridFts?: Partial<HybridFtsSettings> }
      if (j.hybridFts) {
        const n = normalizeHybridFtsSettings(j.hybridFts)
        hybridFtsProfile.value = n.profile
        hybridFtsDictVariant.value = n.dictVariant ?? null
        persistHybridFtsLocal()
      }
    } finally {
      hybridFtsPatchInFlight = false
    }
  }

  async function patchGlobalBudgetTrimToServer(
    patch: Partial<BudgetTrimSettings>,
  ): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ budgetTrim: patch }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as { budgetTrim?: Partial<BudgetTrimSettings> }
    if (j.budgetTrim) {
      const n = normalizeBudgetTrimSettings(j.budgetTrim)
      if (!budgetTrimSettingsEqual(n, budgetTrimSettings.value)) {
        applyBudgetTrimLocal(n, true)
      } else {
        budgetTrimLastSynced = cloneBudgetTrimSettings(n)
      }
    }
  }

  async function patchGlobalPostUserInjectionOrderToServer(
    policy: PostUserInjectionOrderHostPolicy,
  ): Promise<void> {
    const full = normalizePostUserInjectionOrderHostPolicy(policy)
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postUserInjectionOrder: full,
      }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as {
      postUserInjectionOrder?: PostUserInjectionOrderHostPolicy
    }
    if (j.postUserInjectionOrder) {
      const n = normalizePostUserInjectionOrderHostPolicy(
        j.postUserInjectionOrder,
      )
      if (!postUserInjectionOrderHostPolicyEqual(
        n,
        postUserInjectionOrderHostPolicy.value,
      )) {
        applyPostUserInjectionOrderLocal(n, true)
      } else {
        postUserInjectionOrderLastSynced =
          clonePostUserInjectionOrderHostPolicy(n)
      }
    }
  }

  async function patchGlobalPostUserInjectionOrderResetToServer(): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postUserInjectionOrder: null }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    applyPostUserInjectionOrderLocal(
      normalizePostUserInjectionOrderHostPolicy(undefined),
      true,
    )
  }

  async function patchGlobalHistoryToServer(
    patch: Partial<HistorySettings>,
  ): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ history: patch }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as { history?: Partial<HistorySettings> }
    if (j.history) {
      const n = normalizeHistorySettings(j.history)
      historyPatchInFlight = true
      historyLimitEnabled.value = n.limitEnabled
      historyMaxTurns.value = n.maxTurns
      persistHistoryLocal()
      historyPatchInFlight = false
    }
  }

  async function patchGlobalChunkToServer(
    patch: Partial<ChunkSettings>,
  ): Promise<void> {
    const res = await fetch('/api/user-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chunk: patch }),
    })
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(txt.slice(0, 200))
    }
    const j = (await res.json()) as { chunk?: Partial<ChunkSettings> }
    if (j.chunk) {
      const n = normalizeChunkSettings(j.chunk)
      chunkPatchInFlight = true
      chunkTurnsPerFile.value = n.turnsPerFile
      persistChunkLocal(n.turnsPerFile)
      chunkPatchInFlight = false
    }
  }

  watch(
    chunkTurnsPerFile,
    () => {
      schedulePrefPatch('chunk', async () => {
        if (!userPreferencesLoaded.value || chunkPatchInFlight) return
        const n = normalizeChunkSettings({
          turnsPerFile: chunkTurnsPerFile.value,
        })
        if (n.turnsPerFile !== chunkTurnsPerFile.value) {
          chunkTurnsPerFile.value = n.turnsPerFile
          return
        }
        persistChunkLocal(n.turnsPerFile)
        chunkPatchInFlight = true
        try {
          await patchGlobalChunkToServer({ turnsPerFile: n.turnsPerFile })
        } catch {
          /* 设置页可重试 */
        } finally {
          chunkPatchInFlight = false
        }
      })
    },
    { flush: 'post' },
  )

  watch(
    [
      lorebookRecursiveEnabled,
      lorebookMaxRecursionDepth,
      lorebookKeywordTopK,
      lorebookVectorEnabled,
      lorebookVectorTopK,
    ],
    () => {
      schedulePrefPatch('lorebook', async () => {
        if (!userPreferencesLoaded.value || lorebookPatchInFlight) return
        const n = normalizeLorebookSettings({
          recursiveEnabled: lorebookRecursiveEnabled.value,
          maxRecursionDepth: lorebookMaxRecursionDepth.value,
          keywordTopK: lorebookKeywordTopK.value,
          vectorEnabled: lorebookVectorEnabled.value,
          vectorTopK: lorebookVectorTopK.value,
        })
        if (n.keywordTopK !== lorebookKeywordTopK.value) {
          lorebookKeywordTopK.value = n.keywordTopK
          return
        }
        if (n.vectorTopK !== lorebookVectorTopK.value) {
          lorebookVectorTopK.value = n.vectorTopK
          return
        }
        persistLorebookLocal()
        lorebookPatchInFlight = true
        try {
          await patchGlobalLorebookToServer({
            recursiveEnabled: lorebookRecursiveEnabled.value,
            maxRecursionDepth: lorebookMaxRecursionDepth.value,
            keywordTopK: lorebookKeywordTopK.value,
            vectorEnabled: lorebookVectorEnabled.value,
            vectorTopK: lorebookVectorTopK.value,
          })
        } catch {
          /* 设置页可重试 */
        } finally {
          lorebookPatchInFlight = false
        }
      })
    },
    { flush: 'post' },
  )

  watch(
    [historyLimitEnabled, historyMaxTurns],
    () => {
      schedulePrefPatch('history', async () => {
        if (!userPreferencesLoaded.value || historyPatchInFlight) return
        const n = normalizeHistorySettings({
          limitEnabled: historyLimitEnabled.value,
          maxTurns: historyMaxTurns.value,
        })
        if (n.maxTurns !== historyMaxTurns.value) {
          historyMaxTurns.value = n.maxTurns
          return
        }
        persistHistoryLocal()
        historyPatchInFlight = true
        try {
          await patchGlobalHistoryToServer({
            limitEnabled: historyLimitEnabled.value,
            maxTurns: historyMaxTurns.value,
          })
        } catch {
          /* 设置页可重试 */
        } finally {
          historyPatchInFlight = false
        }
      })
    },
    { flush: 'post' },
  )

  watch(
    [
      memoryEnabled,
      memoryTopK,
      memoryStripPluginBlocks,
      memoryStripBlockTags,
      memoryRecallFuseLastAssistant,
      memoryRecallUserWeight,
    ],
    () => {
      schedulePrefPatch('memory', async () => {
        if (!userPreferencesLoaded.value || memoryPatchInFlight) return
        const n = buildMemoryPatchPayload()
        if (n.memoryTopK !== memoryTopK.value) {
          memoryTopK.value = n.memoryTopK
          return
        }
        if (memorySettingsEqual(n, memoryLastSynced)) return
        persistMemoryLocal()
        memoryPatchInFlight = true
        try {
          await patchGlobalMemoryToServer(n)
        } catch {
          /* 设置页可重试 */
        } finally {
          memoryPatchInFlight = false
        }
      })
    },
    { flush: 'post' },
  )

  watch(
    [
      knowledgeEnabled,
      knowledgeTopK,
      knowledgeChunkSizeChars,
      knowledgeChunkOverlapChars,
    ],
    () => {
      schedulePrefPatch('knowledge', async () => {
        if (!userPreferencesLoaded.value || knowledgePatchInFlight) return
        const n = buildKnowledgePatchPayload()
        if (n.topK !== knowledgeTopK.value) {
          knowledgeTopK.value = n.topK
          return
        }
        if (n.chunkSizeChars !== knowledgeChunkSizeChars.value) {
          knowledgeChunkSizeChars.value = n.chunkSizeChars
          return
        }
        if (n.chunkOverlapChars !== knowledgeChunkOverlapChars.value) {
          knowledgeChunkOverlapChars.value = n.chunkOverlapChars
          return
        }
        if (knowledgeSettingsEqual(n, knowledgeLastSynced)) return
        persistKnowledgeLocal()
        knowledgePatchInFlight = true
        try {
          await patchGlobalKnowledgeToServer(n)
        } catch {
          /* 设置页可重试 */
        } finally {
          knowledgePatchInFlight = false
        }
      })
    },
    { flush: 'post' },
  )

  watch(
    budgetTrimSettings,
    (v) => {
      schedulePrefPatch('budgetTrim', async () => {
        if (!userPreferencesLoaded.value || budgetTrimPatchInFlight) return
        const n = normalizeBudgetTrimSettings(v)
        if (!budgetTrimSettingsEqual(n, v)) {
          applyBudgetTrimLocal(n, false)
          return
        }
        if (budgetTrimSettingsEqual(n, budgetTrimLastSynced)) return
        budgetTrimPatchInFlight = true
        try {
          await patchGlobalBudgetTrimToServer({
            trimOrder: [...n.trimOrder],
            minRetain: { ...n.minRetain },
          })
          budgetTrimLastSynced = cloneBudgetTrimSettings(
            budgetTrimSettings.value,
          )
        } catch {
          /* 设置页可重试 */
        } finally {
          budgetTrimPatchInFlight = false
        }
      })
    },
    { deep: true, flush: 'post' },
  )

  watch(
    postUserInjectionOrderHostPolicy,
    (v) => {
      schedulePrefPatch('postUserInjectionOrder', async () => {
        if (!userPreferencesLoaded.value || postUserInjectionOrderPatchInFlight) {
          return
        }
        const n = normalizePostUserInjectionOrderHostPolicy(v)
        if (!postUserInjectionOrderHostPolicyEqual(n, v)) {
          applyPostUserInjectionOrderLocal(n, false)
          return
        }
        if (postUserInjectionOrderHostPolicyEqual(n, postUserInjectionOrderLastSynced)) {
          return
        }
        postUserInjectionOrderPatchInFlight = true
        try {
          await patchGlobalPostUserInjectionOrderToServer(n)
          postUserInjectionOrderLastSynced =
            clonePostUserInjectionOrderHostPolicy(
              postUserInjectionOrderHostPolicy.value,
            )
        } catch {
          /* 设置页可重试 */
        } finally {
          postUserInjectionOrderPatchInFlight = false
        }
      })
    },
    { deep: true, flush: 'post' },
  )

  watch(
    [embeddingProvider, embeddingApiKeyId, embeddingUseApiKeyAuth, embeddingDimensions],
    scheduleEmbeddingPatch,
    { flush: 'post' },
  )

  let loadPrefsInflight: Promise<void> | null = null

  function resetUserPreferencesLoadState(): void {
    userPreferencesLoaded.value = false
    loadPrefsInflight = null
  }

  function clearSessionData(): void {
    for (const t of prefPatchTimers.values()) clearTimeout(t)
    prefPatchTimers.clear()
    if (embeddingPatchTimer) {
      clearTimeout(embeddingPatchTimer)
      embeddingPatchTimer = null
    }
    lorebookPatchInFlight = false
    historyPatchInFlight = false
    memoryPatchInFlight = false
    knowledgePatchInFlight = false
    hybridFtsPatchInFlight = false
    budgetTrimPatchInFlight = false
    postUserInjectionOrderPatchInFlight = false
    embeddingPatchInFlight = false
    chunkPatchInFlight = false
    defaultAuthorsNotePatchInFlight = false

    writeChatPromptSnapshot.value = readStoredWriteChatPrompt()
    promptDebugMaxStored.value = readStoredPromptMaxStored()
    const lore = normalizeLorebookSettings(undefined)
    lorebookRecursiveEnabled.value = lore.recursiveEnabled
    lorebookMaxRecursionDepth.value = lore.maxRecursionDepth
    lorebookVectorEnabled.value = lore.vectorEnabled
    lorebookVectorTopK.value = lore.vectorTopK
    lorebookKeywordTopK.value = lore.keywordTopK
    const hist = normalizeHistorySettings(undefined)
    historyLimitEnabled.value = hist.limitEnabled
    historyMaxTurns.value = hist.maxTurns
    const mem = normalizeMemorySettings(undefined)
    applyMemorySettingsFromNormalized(mem)
    memoryLastSynced = cloneMemorySettings(mem)
    const know = normalizeKnowledgeSettings(undefined)
    applyKnowledgeSettingsFromNormalized(know)
    knowledgeLastSynced = cloneKnowledgeSettings(know)
    const hfts = normalizeHybridFtsSettings(undefined)
    hybridFtsProfile.value = hfts.profile
    hybridFtsDictVariant.value = hfts.dictVariant ?? null
    applyBudgetTrimLocal(cloneBudgetTrimSettings(BUDGET_TRIM_SETTINGS_DEFAULTS), true)
    applyPostUserInjectionOrderLocal(
      normalizePostUserInjectionOrderHostPolicy(undefined),
      true,
    )
    applyEmbeddingFromServer(undefined)
    chunkTurnsPerFile.value = normalizeChunkSettings(undefined).turnsPerFile
    defaultAuthorsNote.value = normalizeDefaultAuthorsNoteTemplate(undefined)
    chatFontSizeRem.value = readStoredChatFontSizeRem()
    chatLineHeight.value = readStoredChatLineHeight()
    composerEnterMode.value = readStoredComposerEnterMode()
    embeddingLastSyncedPatch = ''
    budgetTrimLastSynced = cloneBudgetTrimSettings(budgetTrimSettings.value)
    postUserInjectionOrderLastSynced = clonePostUserInjectionOrderHostPolicy(
      postUserInjectionOrderHostPolicy.value,
    )
    resetUserPreferencesLoadState()
  }

  async function loadUserPreferencesFromServer(): Promise<void> {
    if (userPreferencesLoaded.value) return
    if (!loadPrefsInflight) {
      loadPrefsInflight = (async () => {
      try {
        const res = await fetch('/api/user-preferences')
        if (!res.ok) return
        const doc = (await res.json()) as {
          lorebook?: Partial<LorebookSettings>
          history?: Partial<HistorySettings>
          memory?: Partial<MemorySettings>
          knowledge?: Partial<KnowledgeSettings>
          budgetTrim?: Partial<BudgetTrimSettings>
          embeddingApi?: Partial<EmbeddingApiSettings>
          chunk?: Partial<ChunkSettings>
          defaultAuthorsNote?: Partial<DefaultAuthorsNoteTemplate>
          hybridFts?: Partial<HybridFtsSettings>
          postUserInjectionOrder?: Partial<PostUserInjectionOrderHostPolicy>
        }
        lorebookPatchInFlight = true
        historyPatchInFlight = true
        memoryPatchInFlight = true
        knowledgePatchInFlight = true
        hybridFtsPatchInFlight = true
        embeddingPatchInFlight = true
        chunkPatchInFlight = true
        budgetTrimPatchInFlight = true
        defaultAuthorsNotePatchInFlight = true
        postUserInjectionOrderPatchInFlight = true
        const lore = normalizeLorebookSettings(doc.lorebook)
        lorebookRecursiveEnabled.value = lore.recursiveEnabled
        lorebookMaxRecursionDepth.value = lore.maxRecursionDepth
        lorebookVectorEnabled.value = lore.vectorEnabled
        lorebookVectorTopK.value = lore.vectorTopK
        lorebookKeywordTopK.value = lore.keywordTopK
        persistLorebookLocal()
        const hist = normalizeHistorySettings(doc.history)
        historyLimitEnabled.value = hist.limitEnabled
        historyMaxTurns.value = hist.maxTurns
        persistHistoryLocal()
        const mem = normalizeMemorySettings(doc.memory)
        applyMemorySettingsFromNormalized(mem)
        memoryLastSynced = cloneMemorySettings(mem)
        persistMemoryLocal()
        const know = normalizeKnowledgeSettings(doc.knowledge)
        applyKnowledgeSettingsFromNormalized(know)
        knowledgeLastSynced = cloneKnowledgeSettings(know)
        persistKnowledgeLocal()
        const hfts = normalizeHybridFtsSettings(doc.hybridFts)
        hybridFtsProfile.value = hfts.profile
        hybridFtsDictVariant.value = hfts.dictVariant ?? null
        persistHybridFtsLocal()
        const bt = normalizeBudgetTrimSettings(doc.budgetTrim)
        applyBudgetTrimLocal(bt, true)
        applyEmbeddingFromServer(doc.embeddingApi)
        const chunk = normalizeChunkSettings(doc.chunk)
        chunkTurnsPerFile.value = chunk.turnsPerFile
        persistChunkLocal(chunk.turnsPerFile)
        defaultAuthorsNote.value = normalizeDefaultAuthorsNoteTemplate(
          doc.defaultAuthorsNote,
        )
        const injectionOrder = normalizePostUserInjectionOrderHostPolicy(
          doc.postUserInjectionOrder,
        )
        applyPostUserInjectionOrderLocal(injectionOrder, true)
        syncEmbeddingLastSyncedPatch()
      } catch {
        /* 使用 localStorage 缓存 */
      } finally {
        lorebookPatchInFlight = false
        historyPatchInFlight = false
        memoryPatchInFlight = false
        knowledgePatchInFlight = false
        hybridFtsPatchInFlight = false
        budgetTrimPatchInFlight = false
        embeddingPatchInFlight = false
        chunkPatchInFlight = false
        defaultAuthorsNotePatchInFlight = false
        postUserInjectionOrderPatchInFlight = false
        userPreferencesLoaded.value = true
        loadPrefsInflight = null
      }
      })()
    }
    return loadPrefsInflight
  }

  function setWriteChatPromptSnapshot(v: boolean) {
    writeChatPromptSnapshot.value = v
  }

  function setPromptDebugMaxStored(n: number) {
    promptDebugMaxStored.value = clampPromptMaxStored(n)
  }

  function setLorebookRecursiveEnabled(v: boolean) {
    lorebookRecursiveEnabled.value = v
  }

  function setLorebookMaxRecursionDepth(n: number) {
    lorebookMaxRecursionDepth.value = normalizeLorebookSettings({
      recursiveEnabled: true,
      maxRecursionDepth: n,
    }).maxRecursionDepth
  }

  function setLorebookVectorEnabled(v: boolean) {
    lorebookVectorEnabled.value = v
  }

  function setLorebookVectorTopK(n: number) {
    lorebookVectorTopK.value = normalizeLorebookSettings({
      vectorEnabled: true,
      vectorTopK: n,
    }).vectorTopK
  }

  function setLorebookKeywordTopK(n: number) {
    lorebookKeywordTopK.value = normalizeLorebookSettings({
      keywordTopK: n,
    }).keywordTopK
  }

  function setHistoryLimitEnabled(v: boolean) {
    historyLimitEnabled.value = v
  }

  function setHistoryMaxTurns(n: number) {
    historyMaxTurns.value = normalizeHistorySettings({
      limitEnabled: true,
      maxTurns: n,
    }).maxTurns
  }

  function setMemoryEnabled(v: boolean) {
    memoryEnabled.value = v
  }

  function setMemoryTopK(n: number) {
    memoryTopK.value = normalizeMemorySettings({
      memoryEnabled: true,
      memoryTopK: n,
    }).memoryTopK
  }

  function setHybridFtsProfile(profile: HybridFtsProfile) {
    hybridFtsProfile.value = normalizeHybridFtsSettings({ profile }).profile
  }

  async function confirmHybridFtsChange(
    payload: { profile: HybridFtsProfile; dictVariant: HybridFtsDictVariant | null },
  ): Promise<void> {
    const n = normalizeHybridFtsSettings({
      profile: payload.profile,
      dictVariant: payload.dictVariant,
    })
    await patchGlobalHybridFtsToServer({
      profile: n.profile,
      dictVariant: n.dictVariant,
    })
  }

  function isHybridFtsPatchInFlight(): boolean {
    return hybridFtsPatchInFlight
  }

  function isDefaultAuthorsNotePatchInFlight(): boolean {
    return defaultAuthorsNotePatchInFlight
  }

  function setEmbeddingApiKeyId(id: string | null) {
    embeddingApiKeyId.value = id
    embeddingApiKey.value = ''
    embeddingApiKeyDirty.value = false
  }

  function markEmbeddingApiKeyDirty() {
    embeddingApiKeyDirty.value = true
  }

  const isEmbeddingKeyConfigured = computed(() => {
    if (embeddingApiKeyDirty.value) return Boolean(embeddingApiKey.value.trim())
    const formKeyId =
      typeof embeddingApiKeyId.value === 'string' && embeddingApiKeyId.value.trim()
        ? embeddingApiKeyId.value.trim()
        : null
    const savedKeyId =
      typeof embeddingLoadedApiKeyId.value === 'string' &&
      embeddingLoadedApiKeyId.value.trim()
        ? embeddingLoadedApiKeyId.value.trim()
        : null
    if (formKeyId) {
      if (formKeyId === savedKeyId && embeddingKeyConfigured.value) return true
      const keychain = useApiKeysStore()
      const entry = keychain.findById(formKeyId)
      return Boolean(entry?.keyConfigured)
    }
    return Boolean(!savedKeyId && embeddingKeyConfigured.value)
  })

  function setEmbeddingDimensions(n: number | null) {
    embeddingDimensions.value = normalizeEmbeddingDimensions(n)
  }

  function setChatFontSizeRem(n: number) {
    chatFontSizeRem.value = normalizeChatFontSizeRem(n)
  }

  function setChatLineHeight(n: number) {
    chatLineHeight.value = normalizeChatLineHeight(n)
  }

  function setChunkTurnsPerFile(n: number) {
    chunkTurnsPerFile.value = normalizeChunkSettings({
      turnsPerFile: n,
    }).turnsPerFile
  }

  return {
    writeChatPromptSnapshot,
    setWriteChatPromptSnapshot,
    promptDebugMaxStored,
    setPromptDebugMaxStored,
    lorebookRecursiveEnabled,
    lorebookMaxRecursionDepth,
    setLorebookRecursiveEnabled,
    setLorebookMaxRecursionDepth,
    lorebookVectorEnabled,
    lorebookVectorTopK,
    setLorebookVectorEnabled,
    setLorebookVectorTopK,
    lorebookKeywordTopK,
    setLorebookKeywordTopK,
    historyLimitEnabled,
    historyMaxTurns,
    setHistoryLimitEnabled,
    setHistoryMaxTurns,
    memoryEnabled,
    memoryTopK,
    memoryStripPluginBlocks,
    memoryStripBlockTags,
    memoryRecallFuseLastAssistant,
    memoryRecallUserWeight,
    setMemoryEnabled,
    setMemoryTopK,
    knowledgeEnabled,
    knowledgeTopK,
    knowledgeChunkSizeChars,
    knowledgeChunkOverlapChars,
    hybridFtsProfile,
    hybridFtsDictVariant,
    setHybridFtsProfile,
    confirmHybridFtsChange,
    isHybridFtsPatchInFlight,
    isDefaultAuthorsNotePatchInFlight,
    budgetTrimSettings,
    postUserInjectionOrderHostPolicy,
    resetPostUserInjectionOrderHostPolicy,
    patchGlobalPostUserInjectionOrderResetToServer,
    embeddingProvider,
    embeddingBaseUrl,
    embeddingApiKey,
    embeddingApiKeyId,
    embeddingUseApiKeyAuth,
    embeddingKeyConfigured,
    embeddingApiKeyDirty,
    isEmbeddingKeyConfigured,
    markEmbeddingApiKeyDirty,
    flushEmbeddingToServer,
    embeddingModel,
    setEmbeddingApiKeyId,
    embeddingDimensions,
    setEmbeddingDimensions,
    chatFontSizeRem,
    setChatFontSizeRem,
    chatLineHeight,
    setChatLineHeight,
    composerEnterMode,
    chunkTurnsPerFile,
    setChunkTurnsPerFile,
    defaultAuthorsNote,
    patchGlobalDefaultAuthorsNoteToServer,
    userPreferencesLoaded,
    resetUserPreferencesLoadState,
    clearSessionData,
    loadUserPreferencesFromServer,
  }
})
