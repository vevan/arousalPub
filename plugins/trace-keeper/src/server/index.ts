import type { PluginPromptInjection } from '../../../../shared/plugin-prompt-injection.js'
export type { PluginPromptInjection }
import {
  POST_USER_INJECTION_ORDER_SLOT_DEFAULTS,
  resolveAssembleInjectionOrderSlot,
} from '../../../../shared/post-user-injection-order.js'
import { PLUGIN_ID } from '../constants.js'
import {
  DEFAULT_TRACE_BUNDLE,
  repairLlmJsonEnabled,
  resolveTraceBundle,
  trackerEpochFromSettings,
} from '../bundle-resolve.js'
import { rewriteAssistantTraceBlocks } from '../parse-block.js'
import { buildTrackerSystemPrompt } from '../tracker-prompt.js'
import { regenerateSeparateState } from './separate-regenerate.js'
import { patchTraceKeeperState } from './patch-state.js'
import { segmentIndexForAction } from '../host-segment-snapshot.js'

/** DOC/devNotes/38 §3.2 · manifest `assembleInjection.slots.default` 可覆盖 */
const TRACE_KEEPER_CHAT_DEPTH = 0

type ServerApi = {
  getUserPluginSettings: (pluginId: string) => Promise<Record<string, unknown>>
  getConversationPluginSettings: (
    conversationId: string,
    pluginId: string,
  ) => Promise<Record<string, unknown>>
  runPluginComplete?: (req: {
    conversationId?: string
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
    responseFormat?: 'json_object' | 'text'
  }) => Promise<
    | { ok: true; content: string }
    | { ok: false; code: string }
  >
}

export type TraceKeeperInjectionContext = {
  pluginId: string
  macroContext: { conversationId?: string }
  plugins?: Record<string, unknown> | null
  tokenModel?: string
  injectionOrderSlots?: Record<string, number>
}

export { buildTrackerSystemPrompt } from '../tracker-prompt.js'
export { DEFAULT_TRACE_BUNDLE, resolveTraceBundle } from '../bundle-resolve.js'
export {
  formatPluginContextBlocks,
  TRACE_KEEPER_SEPARATE_LAYOUT,
} from './complete-context-hooks.js'

export async function resolveTraceKeeperInjection(
  ctx: TraceKeeperInjectionContext,
  api: ServerApi,
): Promise<{ systemText: string } | null> {
  if (ctx.pluginId !== PLUGIN_ID) return null

  const conversationId = ctx.macroContext.conversationId?.trim()
  if (!conversationId) return null

  const [userSettings, convSettings] = await Promise.all([
    api.getUserPluginSettings(PLUGIN_ID),
    api.getConversationPluginSettings(conversationId, PLUGIN_ID),
  ])
  const bundle = resolveTraceBundle({
    userSettings,
    convSettings,
    embeddedBundle: DEFAULT_TRACE_BUNDLE,
  })

  return {
    systemText: buildTrackerSystemPrompt(bundle),
  }
}

export async function resolveAfterAssemblePromptsAddition(
  ctx: TraceKeeperInjectionContext,
  api: ServerApi,
): Promise<PluginPromptInjection[] | null> {
  const injection = await resolveTraceKeeperInjection(ctx, api)
  if (!injection) return null
  return [
    {
      role: 'system',
      content: injection.systemText,
      position: {
        kind: 'chat',
        depth: TRACE_KEEPER_CHAT_DEPTH,
        injectionOrder: resolveAssembleInjectionOrderSlot(
          ctx.injectionOrderSlots,
          'default',
          POST_USER_INJECTION_ORDER_SLOT_DEFAULTS.default,
        ),
      },
    },
  ]
}

export async function resolveTurnPluginEntriesFromAssistant(
  ctx: {
    assistantContent: string
    conversationId?: string
    receiveContentSync?: boolean
  },
  api: ServerApi,
) {
  const userSettings = await api.getUserPluginSettings(PLUGIN_ID)
  // 手动改正文：严格解析。用户若选「修复」，客户端已把正文改成合法 JSON。
  // Together 落盘：按 repairLlmJson；成功时回写 canonical 块，正文与快照同源。
  const repair =
    ctx.receiveContentSync === true ? false : repairLlmJsonEnabled(userSettings)
  const rewritten = rewriteAssistantTraceBlocks(ctx.assistantContent, repair)
  if (!rewritten.state) return []

  let epoch = 0
  const conversationId = ctx.conversationId?.trim()
  if (conversationId) {
    const convSettings = await api.getConversationPluginSettings(
      conversationId,
      PLUGIN_ID,
    )
    epoch = trackerEpochFromSettings(convSettings)
  }

  const entries = [
    {
      pluginId: PLUGIN_ID,
      schemaVersion: 1,
      payload: { state: rewritten.state, epoch },
    },
  ]
  if (rewritten.content !== ctx.assistantContent) {
    return { entries, assistantContent: rewritten.content }
  }
  return entries
}

export async function resolveConversationPersistExtras(
  ctx: {
    conversationIndex: { id?: string; pluginSettings?: Record<string, unknown> }
  },
  api: ServerApi,
) {
  const conversationId = ctx.conversationIndex.id?.trim()
  if (!conversationId) return {}
  const convSettings = await api.getConversationPluginSettings(
    conversationId,
    PLUGIN_ID,
  )
  return { trackerEpoch: trackerEpochFromSettings(convSettings) }
}

export async function onCharacterPrimaryChanged(
  ctx: { conversationId: string },
  api: ServerApi,
) {
  const convSettings = await api.getConversationPluginSettings(
    ctx.conversationId,
    PLUGIN_ID,
  )
  const epoch = trackerEpochFromSettings(convSettings)
  return { pluginSettings: { trackerEpoch: epoch + 1 } }
}

export async function runPluginAction(
  action: string,
  body: Record<string, unknown>,
  api: ServerApi,
) {
  const conversationId =
    typeof body.conversationId === 'string' ? body.conversationId.trim() : ''
  if (!conversationId) {
    return { ok: false as const, code: 'invalid_conversation_id' }
  }

  if (action === 'regenerate-separate') {
    const turnOrdinal =
      typeof body.turnOrdinal === 'number' && Number.isFinite(body.turnOrdinal)
        ? Math.round(body.turnOrdinal)
        : undefined
    const debugCapture = body.debugCapture === true
    const hostApi = api as Parameters<typeof regenerateSeparateState>[1]
    const targetOrdinal =
      turnOrdinal ??
      (await hostApi.readConversationTurnsTail(conversationId, 1)).slice(-1)[0]
        ?.turnOrdinal
    let segmentIndex: number | undefined
    if (typeof targetOrdinal === 'number') {
      const snap = await hostApi.readConversationTurnAtOrdinal(
        conversationId,
        targetOrdinal,
      )
      if (snap) {
        const resolved = segmentIndexForAction(snap, body)
        if (!resolved.ok) {
          return {
            ok: false as const,
            code: resolved.code,
            status: resolved.status,
          }
        }
        segmentIndex = resolved.segmentIndex
      }
    }
    const result = await regenerateSeparateState(
      {
        conversationId,
        turnOrdinal,
        segmentIndex,
        debugCapture,
      },
      hostApi,
    )
    if (!result.ok) {
      const status =
        result.code === 'parse_failed' || result.code === 'assistant_content_empty'
          ? 422
          : result.code === 'turn_not_found' || result.code === 'no_turns'
            ? 404
            : 400
      return { ok: false as const, code: result.code, status, debug: result.debug }
    }
    if (!result.receiveId || typeof result.assistantContent !== 'string') {
      return { ok: false as const, code: 'turn_update_failed', status: 500 }
    }
    return {
      ok: true as const,
      state: result.state,
      turnOrdinal: result.turnOrdinal,
      receiveId: result.receiveId,
      ...(result.debug ? { debug: result.debug } : {}),
      turnMerge: {
        turnOrdinal: result.turnOrdinal,
        receiveId: result.receiveId,
        assistantContent: result.assistantContent,
        entry: result.entry,
      },
    }
  }

  if (action === 'patch-state') {
    const turnOrdinal =
      typeof body.turnOrdinal === 'number' && Number.isFinite(body.turnOrdinal)
        ? Math.round(body.turnOrdinal)
        : NaN
    const hostApi = api as Parameters<typeof patchTraceKeeperState>[1]
    let segmentIndex: number | undefined
    if (Number.isFinite(turnOrdinal)) {
      const snap = await hostApi.readConversationTurnAtOrdinal(
        conversationId,
        Math.round(turnOrdinal),
      )
      if (snap) {
        const resolved = segmentIndexForAction(snap, body)
        if (!resolved.ok) {
          return {
            ok: false as const,
            code: resolved.code,
            status: resolved.status,
          }
        }
        segmentIndex = resolved.segmentIndex
      }
    }
    const result = await patchTraceKeeperState(
      {
        conversationId,
        turnOrdinal,
        state: body.state,
        ...(segmentIndex !== undefined ? { segmentIndex } : {}),
      },
      hostApi,
    )
    if (!result.ok) {
      const status =
        result.code === 'invalid_state'
          ? 422
          : result.code === 'turn_not_found' || result.code === 'no_turns'
            ? 404
            : result.code === 'invalid_conversation_id' ||
                result.code === 'invalid_turn_ordinal'
              ? 400
              : 400
      return { ok: false as const, code: result.code, status }
    }
    if (!result.receiveId || typeof result.assistantContent !== 'string') {
      return { ok: false as const, code: 'receive_not_found', status: 500 }
    }
    return {
      ok: true as const,
      state: result.state,
      turnOrdinal: result.turnOrdinal,
      receiveId: result.receiveId,
      turnMerge: {
        turnOrdinal: result.turnOrdinal,
        receiveId: result.receiveId,
        assistantContent: result.assistantContent,
        entry: result.entry,
      },
    }
  }

  return { ok: false as const, code: 'unknown_action', status: 404 }
}
