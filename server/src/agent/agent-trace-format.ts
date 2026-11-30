import {
  AGENT_AUDIT_ARGS_PREVIEW,
  AGENT_AUDIT_RESULT_PREVIEW,
  previewAgentToolText,
} from './agent-limits.js'
import type { AgentLoopProgressEvent } from './agent-loop.js'
import type { AgentLoopToolTrace } from './types.js'

function armLabel(armId?: string): string {
  return armId ? ` · arm \`${armId}\`` : ''
}

export function formatStepStartReasoningChunk(
  stepIndex: number,
  toolsOffered: number,
  armId?: string,
): string {
  return `\n### Agent · step ${stepIndex + 1}${armLabel(armId)} · start\n\ntools offered: ${toolsOffered}\n`
}

export function formatFinalReasoningChunk(
  stepIndex: number,
  finishReason: string,
  usedTools: boolean,
  armId?: string,
): string {
  const note = usedTools
    ? 'final answer after tools'
    : 'no tool_calls · model answered directly'
  return `\n### Agent · step ${stepIndex + 1}${armLabel(armId)} · final (${finishReason})\n\n${note}\n`
}

export function formatToolCallsReasoningChunk(
  stepIndex: number,
  tools: AgentLoopToolTrace[],
  armId?: string,
): string {
  const lines = [
    `\n### Agent · step ${stepIndex + 1}${armLabel(armId)} · tool_calls\n`,
  ]
  for (const t of tools) {
    lines.push(`- **${t.name}**`)
    lines.push('```json')
    lines.push(previewAgentToolText(t.arguments || '{}', AGENT_AUDIT_ARGS_PREVIEW))
    lines.push('```')
  }
  return `${lines.join('\n')}\n`
}

export function formatToolResultReasoningChunk(
  stepIndex: number,
  tool: AgentLoopToolTrace,
  armId?: string,
): string {
  const status = tool.ok === false ? 'error' : 'ok'
  const lines = [
    `\n### Agent · step ${stepIndex + 1}${armLabel(armId)} · \`${tool.name}\` → ${status}\n`,
  ]
  if (tool.ok === false && tool.errorCode) {
    lines.push(`code: \`${tool.errorCode}\``)
  }
  lines.push('```')
  lines.push(
    previewAgentToolText(tool.result || '', AGENT_AUDIT_RESULT_PREVIEW),
  )
  lines.push('```')
  return `${lines.join('\n')}\n`
}

export type AgentProgressEventForTrace = AgentLoopProgressEvent & {
  armId?: string
}

export function formatProgressReasoningChunk(
  ev: AgentProgressEventForTrace,
): string | null {
  const armId = ev.armId
  if (ev.type === 'step_start') {
    return formatStepStartReasoningChunk(ev.stepIndex, ev.toolsOffered, armId)
  }
  if (ev.type === 'tool_calls') {
    return formatToolCallsReasoningChunk(ev.stepIndex, ev.tools, armId)
  }
  if (ev.type === 'tool_result') {
    return formatToolResultReasoningChunk(ev.stepIndex, ev.tool, armId)
  }
  if (ev.type === 'final') {
    return formatFinalReasoningChunk(
      ev.stepIndex,
      ev.finishReason,
      ev.usedTools,
      armId,
    )
  }
  if (ev.type === 'prose_committed') {
    return `\n### Agent · step ${ev.stepIndex + 1}${armLabel(armId)} · prose committed\n\nuser-facing reply locked (${ev.contentChars} chars); write tools next\n`
  }
  return null
}

/** OpenAI 兼容 SSE：把文本追加到思维链 */
export function formatAssistantReasoningSse(reasoningChunk: string): string {
  if (!reasoningChunk) return ''
  return `data: ${JSON.stringify({
    choices: [{ delta: { reasoning_content: reasoningChunk } }],
  })}\n\n`
}

export function formatAssistantContentDeltaSse(contentChunk: string): string {
  if (!contentChunk) return ''
  return `data: ${JSON.stringify({
    choices: [{ delta: { content: contentChunk } }],
  })}\n\n`
}
