export type AssistantContentSaveGuardContext = {
  conversationId: string
  turnOrdinal: number
  segmentIndex: number
  content: string
}

export type AssistantContentSaveGuard = (
  ctx: AssistantContentSaveGuardContext,
) => Promise<string | null>

const guards: AssistantContentSaveGuard[] = []

export function registerAssistantContentSaveGuard(
  guard: AssistantContentSaveGuard,
): () => void {
  guards.push(guard)
  return () => {
    const i = guards.indexOf(guard)
    if (i >= 0) guards.splice(i, 1)
  }
}

/** 依次跑插件守卫；任一返回 null 则取消保存。 */
export async function runAssistantContentSaveGuards(
  ctx: AssistantContentSaveGuardContext,
): Promise<string | null> {
  let content = ctx.content
  for (const guard of guards) {
    const next = await guard({ ...ctx, content })
    if (next == null) return null
    content = next
  }
  return content
}
