import type { ChatMessage } from './codex-chat'

export const shouldQueuePlanImplementationPrompt = (input: {
  turnId: string | null
  latestPlanTurnId: string | null
  turnStatus: string | null | undefined
}) =>
  Boolean(
    input.turnId
    && input.latestPlanTurnId === input.turnId
    && input.turnStatus === 'completed'
  )

export const completedPlan = (messages: ChatMessage[], turnId: string | null) => {
  if (!turnId) return null
  const row = messages.findLast(message =>
    message.turnId === turnId && message.parts.some(part => part.type === 'plan'))
  const part = row?.parts.findLast(part => part.type === 'plan')
  if (!row || row.pending || !part || part.state !== 'done') return null
  return { turnId, itemId: row.id, markdown: part.text }
}

export const approvedPlanError = (markdown?: string) => {
  if (!markdown?.trim()) return 'A completed Markdown plan is required to start a new thread.'
  // Codex counts Unicode scalar values, not UTF-16 code units.
  const maxChars = 1_048_576
  if (markdown.length > maxChars && Array.from(markdown).length > maxChars) {
    return 'The plan exceeds the 1,048,576-character limit. Request a shorter plan.'
  }
  return null
}
