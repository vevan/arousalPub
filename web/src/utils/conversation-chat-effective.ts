import type { useConnectionStore } from '@/stores/connection'
import type { useConversationApiStore } from '@/stores/conversation-api'
import {
  mergePresetWithChatBinding,
  type ResolvedConversationChatDisplay,
} from '@/utils/conversation-api-settings'

type ConnectionStore = ReturnType<typeof useConnectionStore>
type ConversationApiStore = ReturnType<typeof useConversationApiStore>

/** 与服务端 resolveConversationChatCall 对齐的会话有效采样显示。 */
export function resolveEffectiveConversationChatDisplay(
  conn: ConnectionStore,
  conversationApi: ConversationApiStore,
  conversationId: string,
): ResolvedConversationChatDisplay | null {
  const bindingRaw = conversationApi.bindingFor(conversationId)
  const binding =
    bindingRaw != null && bindingRaw.inheritGlobal !== true ? bindingRaw : null
  const presetId =
    binding?.apiConfigId?.trim() ||
    conn.activePresetId ||
    conn.presets[0]?.id ||
    ''
  const preset = conn.presets.find((p) => p.id === presetId) ?? conn.presets[0]
  if (!preset) return null
  return mergePresetWithChatBinding(preset, binding)
}

/** 会话出站就绪：有效模型非空、绑定预设有 Base URL；开启 API Key 认证时还须已配置 Key。 */
export function isEffectiveConversationChatReady(
  conn: ConnectionStore,
  conversationApi: ConversationApiStore,
  conversationId: string,
): boolean {
  const effective = resolveEffectiveConversationChatDisplay(
    conn,
    conversationApi,
    conversationId,
  )
  if (!effective?.model.trim()) return false
  const preset =
    conn.presets.find((p) => p.id === effective.apiPresetId) ?? null
  if (!preset?.baseUrl?.trim()) return false
  if (preset.useApiKeyAuth === false) return true
  return Boolean(preset.keyConfigured)
}
