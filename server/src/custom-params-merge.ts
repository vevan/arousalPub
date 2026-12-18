/** customParams 不得覆盖的顶层键（DOC/devNotes/25 §6） */
export const CUSTOM_PARAMS_PROTECTED_KEYS = new Set([
  'messages',
  'model',
  'stream',
  'input',
  'prompt',
  'tools',
  'tool_choice',
])

/**
 * 浅合并 customParams。
 * 调用方应先写好宿主默认值，再调用本函数，使自定义参数最后进入并可覆盖
 * （如 thinking / stream_options / do_sample）；保护键仍跳过。
 */
export function mergeCustomParamsIntoPayload(
  payload: Record<string, unknown>,
  customParams: Record<string, unknown> | undefined,
): void {
  if (!customParams || typeof customParams !== 'object' || Array.isArray(customParams)) {
    return
  }
  for (const [key, value] of Object.entries(customParams)) {
    if (CUSTOM_PARAMS_PROTECTED_KEYS.has(key)) continue
    payload[key] = value
  }
}
