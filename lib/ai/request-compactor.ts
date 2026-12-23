import { isToolUIPart, type UIMessage } from 'ai'
import { AI_REQUEST_LIMITS } from '@/lib/api/ai-request-limits'
import { serializeToolResult } from './agent/prompt-context'
import { compactToolResultEnvelope } from './context-compactor'

/** Room for JSON structure and fields added after the conversation is measured. */
const SAFETY_MARGIN_BYTES = 32 * 1024

const BYTES_PER_TOKEN = 4
const DEFAULT_CONTEXT_WINDOW = 128_000

/** Share of the context window for repository context plus conversation. The rest is for prompts and output. */
const CONTEXT_WINDOW_SHARE = 0.6

/** The newest results are what the model just asked for, so they may use more of the window. */
const NEWEST_STEP_WINDOW_SHARE = 0.75

/**
 * Longest history to keep, whatever the context window. Every tool call sends the whole
 * conversation again and users pay for each copy, so a 1M-token model does not get
 * five times the history of a 200K one.
 */
const MAX_HISTORY_BYTES = 360_000

/** Models charge for an image by its dimensions, at most about 5,000 tokens, not by its file size. */
const FILE_MODEL_BYTES = 5_000 * BYTES_PER_TOKEN

/** Always leave room for a few results, even on very small models. */
const MIN_CONVERSATION_BYTES = 32 * 1024

const OMITTED_TOOL_RESULT = serializeToolResult({
  omitted: true,
  note: 'This earlier result was removed to save space. Call the tool again if you need it.',
})

export interface ConversationBudget {
  /** Compact older tool results above this size so the conversation fits the model. */
  targetBytes: number
  /** Compact even the newest results above this size, because the model could not read them. */
  stepBytes: number
  /** The server rejects a conversation above this size. Attachments count in full. */
  maxBytes: number
}

const textEncoder = new TextEncoder()

function jsonBytes(value: unknown): number {
  return textEncoder.encode(JSON.stringify(value)).byteLength
}

/**
 * Work out how large the conversation may be next to the other fields of the
 * request, one of which can be the model's `contextWindow` in tokens.
 */
export function getConversationBudget(requestContext: Record<string, unknown>): ConversationBudget {
  const contextBytes = jsonBytes(requestContext)
  const contextWindow = typeof requestContext.contextWindow === 'number'
    ? requestContext.contextWindow
    : DEFAULT_CONTEXT_WINDOW
  const maxBytes = Math.max(0, Math.min(
    AI_REQUEST_LIMITS.aggregateMessageBytes,
    AI_REQUEST_LIMITS.bodyBytes - contextBytes,
  ) - SAFETY_MARGIN_BYTES)
  const roomInWindow = (share: number) => (
    Math.max(MIN_CONVERSATION_BYTES, contextWindow * BYTES_PER_TOKEN * share - contextBytes)
  )
  return {
    maxBytes,
    stepBytes: roomInWindow(NEWEST_STEP_WINDOW_SHARE),
    targetBytes: Math.min(maxBytes, MAX_HISTORY_BYTES, roomInWindow(CONTEXT_WINDOW_SHARE)),
  }
}

/** Drop the oldest whole turns once the conversation has more messages than the server accepts. */
function trimMessageCount(messages: UIMessage[]): UIMessage[] {
  if (messages.length <= AI_REQUEST_LIMITS.messages) return messages
  const recent = messages.slice(-AI_REQUEST_LIMITS.messages)
  const firstUser = recent.findIndex(message => message.role === 'user')
  return firstUser > 0 ? recent.slice(firstUser) : recent
}

type MessagePart = UIMessage['parts'][number]
type ShrinkPart = (part: MessagePart) => MessagePart

const summarizeToolResult: ShrinkPart = part => {
  if (!isToolUIPart(part) || part.state !== 'output-available' || typeof part.output !== 'string') return part
  return { ...part, output: compactToolResultEnvelope(part.type.slice(5), part.output) }
}

const omitToolResult: ShrinkPart = part => (
  isToolUIPart(part) && part.state === 'output-available' && typeof part.output === 'string'
    ? { ...part, output: OMITTED_TOOL_RESULT }
    : part
)

const omitFile: ShrinkPart = part => (
  part.type === 'file' ? { type: 'text', text: `[Attachment ${part.filename ?? ''} removed to save space]` } : part
)

interface PartSlot {
  message: UIMessage
  partIndex: number
}

/** Size of a part in the request (`wire`) and in the model's context window (`model`). */
function measurePart(part: MessagePart): { wire: number; model: number } {
  const wire = jsonBytes(part)
  return { wire, model: part.type === 'file' ? Math.min(wire, FILE_MODEL_BYTES) : wire }
}

/**
 * Shrink a conversation to its budget before it is sent. Only the copy on the wire
 * changes; the messages on screen keep their full results. The oldest results are
 * summarized first, then dropped. Results of the newest step stay complete unless
 * the model could not read them or the server would reject the request. Attachments
 * of the current question are never removed.
 */
export function compactConversation(
  messages: UIMessage[],
  { targetBytes, stepBytes, maxBytes }: ConversationBudget,
): UIMessage[] {
  const trimmed = trimMessageCount(messages)
  const total = { wire: jsonBytes(trimmed), model: 0 }
  total.model = total.wire
  let hasOversizedPart = false
  for (const message of trimmed) {
    for (const part of message.parts) {
      const size = measurePart(part)
      total.model -= size.wire - size.model
      if (isToolUIPart(part) && size.wire > AI_REQUEST_LIMITS.toolPartBytes) hasOversizedPart = true
    }
  }
  if (!hasOversizedPart && total.model <= targetBytes && total.wire <= maxBytes) return trimmed

  const result = trimmed.map(message => ({ ...message, parts: [...message.parts] }))
  const lastMessage = result[result.length - 1]
  const newestStepStart = lastMessage.role === 'assistant'
    ? lastMessage.parts.findLastIndex(part => part.type === 'step-start')
    : 0
  const currentTurnStart = result.findLastIndex(message => message.role === 'user')

  const older: PartSlot[] = []
  const newest: PartSlot[] = []
  const earlierTurns: PartSlot[] = []
  result.forEach((message, messageIndex) => {
    message.parts.forEach((_, partIndex) => {
      const slot = { message, partIndex }
      const isNewest = message === lastMessage && partIndex >= newestStepStart
      ;(isNewest ? newest : older).push(slot)
      if (messageIndex < currentTurnStart) earlierTurns.push(slot)
    })
  })

  const shrinkPart = ({ message, partIndex }: PartSlot, shrink: ShrinkPart) => {
    const part = message.parts[partIndex]
    const smaller = shrink(part)
    if (smaller === part) return
    const before = measurePart(part)
    const after = measurePart(smaller)
    if (after.wire >= before.wire) return
    message.parts[partIndex] = smaller
    total.wire -= before.wire - after.wire
    total.model -= before.model - after.model
  }

  // The server also limits every single result.
  for (const slot of [...older, ...newest]) {
    for (const shrink of [summarizeToolResult, omitToolResult]) {
      if (jsonBytes(slot.message.parts[slot.partIndex]) > AI_REQUEST_LIMITS.toolPartBytes) shrinkPart(slot, shrink)
    }
  }

  const passes = [
    { slots: older, shrink: summarizeToolResult, size: 'model', limit: targetBytes },
    { slots: older, shrink: omitToolResult, size: 'model', limit: targetBytes },
    { slots: earlierTurns, shrink: omitFile, size: 'model', limit: targetBytes },
    { slots: newest, shrink: summarizeToolResult, size: 'model', limit: stepBytes },
    { slots: newest, shrink: omitToolResult, size: 'model', limit: stepBytes },
    { slots: earlierTurns, shrink: omitFile, size: 'wire', limit: maxBytes },
    { slots: older, shrink: summarizeToolResult, size: 'wire', limit: maxBytes },
    { slots: older, shrink: omitToolResult, size: 'wire', limit: maxBytes },
    { slots: newest, shrink: summarizeToolResult, size: 'wire', limit: maxBytes },
    { slots: newest, shrink: omitToolResult, size: 'wire', limit: maxBytes },
  ] as const
  for (const { slots, shrink, size, limit } of passes) {
    for (const slot of slots) {
      if (total[size] <= limit) break
      shrinkPart(slot, shrink)
    }
  }
  return result
}
