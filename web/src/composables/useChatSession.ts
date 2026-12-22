import { useAuthStore } from '@/stores/auth'
import { useApiKeysStore } from '@/stores/apiKeys'
import { useConnectionStore } from '@/stores/connection'
import { useConversationApiStore } from '@/stores/conversation-api'
import { usePreferencesStore } from '@/stores/preferences'
import { useUiContextStore } from '@/stores/ui-context'
import type { ChatPersistPayload, ChatSessionProps, ChatTurnItem } from '@/types/chat-turn'
import {
  defaultGroupChatSettings,
  normalizeGroupChatSettings,
} from '@/utils/group-chat-settings'
import { applyPersistWarning } from '@/utils/chat-messages'
import {
  assistantReasoning,
  assistantText,
  assistantModelName,
  isOpeningTurn,
  reasoningCharsCount,
  turnLabelN,
} from '@/utils/chat-turn-display'
import { fingerprintTurnReceives } from '@/utils/group-chat-turn'
import {
  isEffectiveConversationChatReady,
  resolveEffectiveConversationChatDisplay,
} from '@/utils/conversation-chat-effective'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { createChatCompletionRunner } from './chat-session/completion.js'
import { createReplyEventHub } from './chat-session/reply-events.js'
import { isLastUserTurn } from './chat-session/turn-helpers.js'
import { useAssemblePreview } from './chat-session/use-assemble-preview.js'
import { useChatDisplay } from './chat-session/use-chat-display.js'
import { useChatOutbound } from './chat-session/use-chat-outbound.js'
import { useChatScroll } from './chat-session/use-chat-scroll.js'
import { useComposerDraft } from './chat-session/use-composer-draft.js'
import { useComposerInputHistory } from './chat-session/use-composer-input-history.js'
import { useComposerKeydown } from './chat-session/use-composer-keydown.js'
import { useConversationWriteLock } from './chat-session/use-conversation-write-lock.js'
import { useCopyFeedback } from './chat-session/use-copy-feedback.js'
import { useGenerationTimer } from './chat-session/use-generation-timer.js'
import { useTurnBubbleUi } from './chat-session/use-turn-bubble-ui.js'
import { useTurnEditDelete } from './chat-session/use-turn-edit-delete.js'
import { useTurnList } from './chat-session/use-turn-list.js'
import { useTurnPrompt } from './chat-session/use-turn-prompt.js'
import { createRegexDisplayText } from './chat-session/use-regex-display-text.js'
import { useBoundCharacterDisplayNames } from './chat-session/use-bound-character-display-names.js'
import { canSubmitComposerInput, parseComposerSubmit } from '@/utils/composer-slash'

export type {
  ChatSessionProps,
  ComposerRef,
  AssistantReplyCompleteEvent,
  AssistantReplyPersistedEvent,
} from './chat-session/types.js'
export { ConversationHostError } from './chat-session/types.js'

export function useChatSession(props: ChatSessionProps) {
  const { t } = useI18n()
  const auth = useAuthStore()
  const conn = useConnectionStore()
  const apiKeys = useApiKeysStore()
  const conversationApi = useConversationApiStore()
  const uiContext = useUiContextStore()
  const prefs = usePreferencesStore()
  const { writeChatPromptSnapshot } = storeToRefs(prefs)

  const boundCharacterNames = useBoundCharacterDisplayNames({
    getCharacterIds: () => props.conversationCharacterIds,
    getPropDisplayNames: () => props.conversationCharacterDisplayNames,
  })
  const effectiveCharacterDisplayNames = computed(() =>
    boundCharacterNames.getBoundDisplayNames(),
  )

  const replyEvents = createReplyEventHub()
  const {
    onAssistantReplyComplete,
    onAssistantReplyPersisted,
    onTurnDataChanged,
    onGeneratingChanged,
    emitAssistantReplyComplete,
    emitAssistantReplyPersisted,
    emitTurnDataChanged,
    emitGeneratingChanged,
  } = replyEvents

  const userInput = ref('')
  const turns = ref<ChatTurnItem[]>([])
  const streamingText = ref('')
  const streamingReasoning = ref('')
  const pendingSendTurnOrdinal = ref<number | null>(null)
  const pendingSendSegmentIndex = ref<number | null>(null)
  const pendingSendEstimatedTokens = ref<number | null>(null)
  const pendingReceiveCompletionTokens = ref<number | null>(null)
  const loading = ref(false)
  const errorText = ref('')
  const regeneratingTurnOrdinal = ref<number | null>(null)
  /** 任一插件长流程持有时，禁止 composer 发送。 */
  const pluginHoldTokens = ref(new Set<string>())
  let pluginHoldSequence = 0
  const pluginHoldConversation = computed(() => pluginHoldTokens.value.size > 0)

  const timer = useGenerationTimer()
  const {
    generationTimerTick,
    startGenerationTimer,
    stopGenerationTimer,
    generationElapsedMs,
    dispose: disposeTimer,
  } = timer

  const scroll = useChatScroll()
  const {
    chatScrollEl,
    chatScroller,
    registerChatScroller,
    scrollChatToBottom,
    isNearBottom,
    onGlobalKeyR,
  } = scroll

  const composerDraft = useComposerDraft({
    getConversationId: () => props.conversationId,
    userInput,
    getUserId: () => auth.user?.id ?? auth.defaultUserId ?? 'anonymous',
  })

  const composerInputHistory = useComposerInputHistory({
    getConversationId: () => props.conversationId,
    getUserId: () => auth.user?.id ?? auth.defaultUserId ?? 'anonymous',
    userInput,
  })
  const {
    inputHistory,
    inputHistoryLimits,
    recordOnSend: recordInputHistoryOnSend,
    pinItem: pinInputHistoryItem,
    unpinItem: unpinInputHistoryItem,
    fillFromHistory: fillComposerFromInputHistory,
    applyInputHistoryLimits,
    switchConversationInputHistory,
  } = composerInputHistory

  const awaitingBackgroundResume = ref(false)

  const writeLock = useConversationWriteLock({
    getConversationId: () => props.conversationId,
    loading,
    regeneratingTurnOrdinal,
    awaitingBackgroundResume,
  })
  const {
    conversationWriteLocked,
    isConversationWritable,
    runConversationScope,
    runConversationBatch,
  } = writeLock

  const turnList = useTurnList({
    getConversationId: () => props.conversationId,
    turns,
    userInput,
    pendingSendTurnOrdinal,
    pendingSendSegmentIndex,
    pendingSendEstimatedTokens,
    pendingReceiveCompletionTokens,
    streamingText,
    streamingReasoning,
    clearDraftAfterSend: composerDraft.clearDraftAfterSend,
    scrollChatToBottom,
    chatScrollEl,
    chatScroller,
    onLoadMessagesFailed: () => {
      errorText.value = t('chat.errors.loadMessagesFailed')
    },
    onLoadOlderFailed: () => {
      errorText.value = t('chat.errors.loadOlderFailed')
    },
  })
  const {
    replaceTurnAt,
    clearPendingSend,
    appendPendingUserTurn,
    rollbackPendingUserTurn,
    appendPendingSegment,
    patchPendingSpeakerCharacterId,
    rollbackPendingSegment,
    finalizePendingTurn,
    finalizePendingSegment,
    persistTurnToServer,
    loadMessages: fetchTailMessages,
    loadOlderMessages,
    refreshConversation,
    scrollToTurnOrdinal,
    hasMoreBefore,
    loadingOlder,
    messagesLoading,
  } = turnList

  const effectiveChatDisplay = computed(() =>
    resolveEffectiveConversationChatDisplay(
      conn,
      conversationApi,
      props.conversationId,
    ),
  )
  const effectiveChatStream = computed(
    () => effectiveChatDisplay.value?.stream ?? conn.stream,
  )
  const effectiveShowReasoningChain = computed(
    () => effectiveChatDisplay.value?.showReasoningChain ?? conn.showReasoningChain,
  )
  const effectiveChatModel = computed(
    () => effectiveChatDisplay.value?.model?.trim() || conn.model,
  )
  const effectiveChatContextLength = computed(
    () => effectiveChatDisplay.value?.contextLength ?? conn.contextLength,
  )

  function assertConversationApiReady(): boolean {
    return isEffectiveConversationChatReady(
      conn,
      apiKeys,
      conversationApi,
      props.conversationId,
    )
  }

  const conversationApiReady = computed(() => assertConversationApiReady())

  async function loadMessages() {
    await fetchTailMessages()
    emitTurnDataChanged()
  }

  const completion = createChatCompletionRunner({
    conn,
    getConversationId: () => props.conversationId,
    getModel: () => effectiveChatModel.value,
    assertApiReady: assertConversationApiReady,
    t,
    turns,
    streamingText,
    streamingReasoning,
    pendingSendEstimatedTokens,
    pendingReceiveCompletionTokens,
    pendingSendTurnOrdinal,
    pendingSendSegmentIndex,
    patchPendingSpeakerCharacterId,
    emitAssistantReplyPersisted,
    resolveDurationMs: stopGenerationTimer,
  })
  const {
    assertApiReady,
    runSend,
    runRegenerate,
    runGroupContinue,
    abortChatGeneration,
  } = completion

  function setPersistWarning(persist: ChatPersistPayload | undefined) {
    applyPersistWarning(
      persist,
      (msg) => {
        errorText.value = msg
      },
      t('chat.errors.persistAppendTurnFailed'),
    )
  }

  function endRegeneratingUi() {
    streamingText.value = ''
    streamingReasoning.value = ''
    regeneratingTurnOrdinal.value = null
    pendingSendEstimatedTokens.value = null
    pendingReceiveCompletionTokens.value = null
  }

  const turnEditDelete = useTurnEditDelete({
    turns,
    isConversationWritable,
    replaceTurnAt,
    persistTurnToServer,
    getConversationId: () => props.conversationId,
    loadMessages,
    setErrorText: (msg) => {
      errorText.value = msg
    },
    t,
  })

  const outbound = useChatOutbound({
    turns,
    userInput,
    loading,
    errorText,
    regeneratingTurnOrdinal,
    pendingSendTurnOrdinal,
    pendingSendSegmentIndex,
    pendingSendEstimatedTokens,
    pendingReceiveCompletionTokens,
    streamingText,
    streamingReasoning,
    awaitingBackgroundResume,
    isConversationWritable,
    isConnectionPanelOpen: () => uiContext.connectionPanelOpen,
    assertApiReady,
    runSend,
    runRegenerate,
    runGroupContinue,
    abortChatGeneration,
    getModel: () => effectiveChatModel.value,
    startGenerationTimer,
    stopGenerationTimer,
    setPersistWarning,
    appendPendingUserTurn,
    rollbackPendingUserTurn,
    finalizePendingTurn,
    finalizePendingSegment,
    appendPendingSegment,
    rollbackPendingSegment,
    replaceTurnAt,
    persistTurnToServer,
    loadMessages,
    scrollChatToBottom,
    endRegeneratingUi,
    emitAssistantReplyComplete,
    recordInputHistoryOnSend,
    getBoundDisplayNames: () => boundCharacterNames.getBoundDisplayNames(),
    getCharacterIds: () => props.conversationCharacterIds ?? [],
    isGroupChatEnabled: () => props.groupChatEnabled ?? false,
    getGroupChatSettings: () =>
      normalizeGroupChatSettings(
        props.groupChatSettings ?? defaultGroupChatSettings(),
      ),
    clearComposerAfterSlash: () => {
      composerDraft.clearDraftAfterSend(props.conversationId)
    },
    scrollToTurnOrdinal,
    getConversationId: () => props.conversationId ?? '',
    t,
  })
  const {
    send,
    sendUserText,
    sendWithPlugins,
    regenerateAssistant,
    regenerateWithPlugins,
    slideAssistant,
    jumpAssistantReceive,
    abortCurrentReply,
    continueGroupChat,
    dismissGroupContinue,
    setPendingGroupContinueSpeaker,
    pendingGroupContinue,
    regeneratingSegmentIndex,
    resetBackgroundResumeState,
    onDocumentVisible,
  } = outbound

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
      void onDocumentVisible()
    }
  }

  const bubbleUi = useTurnBubbleUi({
    turns,
    pendingSendTurnOrdinal,
    pendingSendSegmentIndex,
    pendingSendEstimatedTokens,
    pendingReceiveCompletionTokens,
    regeneratingTurnOrdinal,
    regeneratingSegmentIndex,
    streamingText,
    streamEnabled: () => effectiveChatStream.value,
    generationElapsedMs,
    editingTurnOrdinal: turnEditDelete.editingTurnOrdinal,
    editingSegmentIndex: turnEditDelete.editingSegmentIndex,
    editingSide: turnEditDelete.editingSide,
  })

  const isGenerating = computed(
    () =>
      loading.value ||
      regeneratingTurnOrdinal.value !== null ||
      awaitingBackgroundResume.value,
  )

  const canSend = computed(() => {
    if (uiContext.connectionPanelOpen) return false
    if (
      conversationWriteLocked.value ||
      pluginHoldConversation.value ||
      loading.value ||
      messagesLoading.value ||
      regeneratingTurnOrdinal.value !== null ||
      awaitingBackgroundResume.value
    ) {
      return false
    }
    const raw = userInput.value.trim()
    if (!canSubmitComposerInput(raw)) return false
    const { body } = parseComposerSubmit(raw, {
      boundDisplayNames: boundCharacterNames.getBoundDisplayNames(),
    })
    if (!body.trim()) return true
    return assertConversationApiReady()
  })

  const { onComposerKeydown } = useComposerKeydown({
    userInput,
    canSend,
    composerEnterMode: () => prefs.composerEnterMode,
    send,
  })

  const assemblePreview = useAssemblePreview({
    getConversationId: () => props.conversationId,
    userInput,
    getContextLength: () => effectiveChatContextLength.value,
    getModel: () => effectiveChatModel.value,
    t,
  })

  const turnPrompt = useTurnPrompt({
    getConversationId: () => props.conversationId,
    t,
  })

  const display = useChatDisplay({
    conversationUserName: props.conversationUserName,
    getUserCharacterId: () => props.conversationUserCharacterId,
    getCharacterIds: () => props.conversationCharacterIds,
    getBoundDisplayNames: () => boundCharacterNames.getBoundDisplayNames(),
    getAuthUserId: () => auth.user?.id ?? auth.defaultUserId,
    getConnAlias: () => effectiveChatDisplay.value?.alias ?? conn.alias,
    getConnModel: () => effectiveChatModel.value,
    isGroupChatEnabled: () => props.groupChatEnabled === true,
    getGroupChatSettings: () =>
      normalizeGroupChatSettings(props.groupChatSettings),
    t,
  })

  const regexDisplay = createRegexDisplayText({
    turns,
    getUserId: () => auth.user?.id ?? auth.defaultUserId,
  })

  const { copiedTurnKey, copyTurnText } = useCopyFeedback()

  onMounted(() => {
    window.addEventListener('keydown', onGlobalKeyR)
    window.addEventListener('pagehide', composerDraft.flushComposerDraftOnPageHide)
    document.addEventListener('visibilitychange', onVisibilityChange)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onGlobalKeyR)
    window.removeEventListener('pagehide', composerDraft.flushComposerDraftOnPageHide)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    composerDraft.dispose()
    disposeTimer()
  })

  watch(
    () => {
      const turnsList = turns.value
      return turnsList.length > 0
        ? turnsList[turnsList.length - 1]!.turnOrdinal
        : -1
    },
    (lastOrd, prevLastOrd) => {
      if (loadingOlder.value) return
      if (prevLastOrd < 0) return
      if (lastOrd > prevLastOrd) {
        void scrollChatToBottom()
      }
    },
    { flush: 'post' },
  )

  watch(streamingText, () => {
    void scrollChatToBottom({ onlyIfNearBottom: true })
  }, { flush: 'post' })

  watch(regeneratingTurnOrdinal, (cur, prev) => {
    if (prev !== null && cur === null) {
      void nextTick().then(() => scrollChatToBottom())
    }
  })

  watch([loading, regeneratingTurnOrdinal, awaitingBackgroundResume], () => {
    emitGeneratingChanged()
  })

  watch(
    () => auth.user?.id ?? auth.defaultUserId,
    (uid) => {
      if (uid) void regexDisplay.ensureRulesLoaded()
    },
    { immediate: true },
  )

  watch(
    () => props.conversationId,
    (newId, oldId) => {
      // 先中止进行中的流，避免旧会话 SSE/落盘回写到已切换的 turns
      abortChatGeneration()
      resetBackgroundResumeState()
      composerDraft.switchConversationDraft(oldId, newId ?? '')
      switchConversationInputHistory(oldId, newId ?? '')
      turns.value = []
      clearPendingSend()
      pendingSendSegmentIndex.value = null
      errorText.value = ''
      turnEditDelete.resetState()
      dismissGroupContinue()
      pluginHoldTokens.value = new Set()
      emitTurnDataChanged()
      void regexDisplay.ensureRulesLoaded()
      void loadMessages()
    },
    { immediate: true },
  )

  watch(userInput, (text) => {
    composerDraft.scheduleComposerDraftSave(props.conversationId, text)
  })

  watch(
    () =>
      turns.value.map(
        (t) =>
          `${t.turnOrdinal}:${fingerprintTurnReceives(t)}:${JSON.stringify(t.plugins ?? [])}`,
      ),
    () => {
      emitTurnDataChanged()
    },
  )

  const groupChatEnabled = computed(() => props.groupChatEnabled === true)
  const groupChatSettings = computed(() =>
    normalizeGroupChatSettings(props.groupChatSettings),
  )

  return reactive({
    chatScrollEl,
    registerChatScroller,
    scrollChatToBottom,
    isNearBottom,
    turns,
    userInput,
    streamingText,
    streamingReasoning,
    generationTimerTick,
    pendingSendTurnOrdinal,
    loading,
    errorText,
    regeneratingTurnOrdinal,
    editingTurnOrdinal: turnEditDelete.editingTurnOrdinal,
    editingSide: turnEditDelete.editingSide,
    editDraft: turnEditDelete.editDraft,
    deleteDialogOpen: turnEditDelete.deleteDialogOpen,
    deleteDialogMessage: turnEditDelete.deleteDialogMessage,
    ...turnPrompt,
    ...display,
    ...regexDisplay,
    copiedTurnKey,
    ...assemblePreview,
    canSend,
    isGenerating,
    effectiveChatStream,
    effectiveShowReasoningChain,
    effectiveChatModel,
    abortCurrentReply,
    inputHistory,
    inputHistoryLimits,
    pinInputHistoryItem,
    unpinInputHistoryItem,
    fillComposerFromInputHistory,
    applyInputHistoryLimits,
    loadMessages,
    loadOlderMessages,
    conversationId: props.conversationId,
    conversationCharacterIds: props.conversationCharacterIds,
    conversationCharacterDisplayNames: effectiveCharacterDisplayNames,
    conversationWriteLocked,
    pluginHoldConversation,
    hasMoreBefore,
    loadingOlder,
    messagesLoading,
    acquirePluginHold(owner: string) {
      if (!owner) throw new Error('plugin_hold_owner_required')
      const token = `${owner}:${++pluginHoldSequence}`
      pluginHoldTokens.value = new Set([...pluginHoldTokens.value, token])
      return token
    },
    releasePluginHold(owner: string, token: string) {
      if (!token.startsWith(`${owner}:`)) throw new Error('plugin_hold_owner_mismatch')
      const next = new Set(pluginHoldTokens.value)
      next.delete(token)
      pluginHoldTokens.value = next
    },
    hasPluginHold(owner: string, token: string) {
      if (!token.startsWith(`${owner}:`)) return false
      return pluginHoldTokens.value.has(token)
    },
    runConversationScope,
    runConversationBatch,
    refreshConversation,
    writeChatPromptSnapshot,
    turnLabelN,
    ...bubbleUi,
    isOpeningTurn,
    assistantText,
    assistantReasoning,
    reasoningCharsCount,
    assistantModelName,
    conversationApiReady,
    send,
    onComposerKeydown,
    slideAssistant,
    jumpAssistantReceive,
    regenerateAssistant,
    continueGroupChat,
    dismissGroupContinue,
    setPendingGroupContinueSpeaker,
    pendingGroupContinue,
    groupChatEnabled,
    groupChatSettings,
    isEditingAssistantSegment: turnEditDelete.isEditingAssistantSegment,
    openEditAssistant: turnEditDelete.openEditAssistant,
    openEditUser: turnEditDelete.openEditUser,
    cancelEdit: turnEditDelete.cancelEdit,
    saveEdit: turnEditDelete.saveEdit,
    requestDelete: turnEditDelete.requestDelete,
    requestDeleteWholeTurnFromUser: turnEditDelete.requestDeleteWholeTurnFromUser,
    cancelDelete: turnEditDelete.cancelDelete,
    confirmDelete: turnEditDelete.confirmDelete,
    copyTurnText,
    sendWithPlugins,
    sendUserText,
    regenerateWithPlugins,
    isLastUserTurn: (turn: ChatTurnItem) => isLastUserTurn(turns.value, turn),
    onAssistantReplyComplete,
    onAssistantReplyPersisted,
    onTurnDataChanged,
    onGeneratingChanged,
  })
}
