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

/**
 * Budget at most this many tokens of context window. Every tool call sends the whole
 * conversation again and users pay for each copy, so a 1M-token model does not get
 * five times the history of a 200K one.
 */
const MAX_BUDGETED_WINDOW = 200_000

/** Always leave room for a few results, even on very small models. */
const MIN_CONVERSATION_BYTES = 32 * 1024

const OMITTED_TOOL_RESULT = serializeToolResult({
  omitted: true,
  note: 'This earlier result was removed to save space. Call the tool again if you need it.',
})

export interface ConversationBudget {
  /** Compact older tool results above this size so the conversation fits the model. */
  targetBytes: number
  /** The server rejects anything above this size, so even the newest results must shrink. */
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
  const modelBytes = Math.min(contextWindow, MAX_BUDGETED_WINDOW) * BYTES_PER_TOKEN * CONTEXT_WINDOW_SHARE - contextBytes
  return {
    maxBytes,
    targetBytes: Math.min(maxBytes, Math.max(MIN_CONVERSATION_BYTES, modelBytes)),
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

/**
 * Shrink a conversation to its budget before it is sent. Only the copy on the wire
 * changes; the messages on screen keep their full results. The oldest results are
 * summarized first, then dropped. Results of the newest step stay complete unless
 * the server would reject the request.
 */
export function compactConversation(
  messages: UIMessage[],
  { targetBytes, maxBytes }: ConversationBudget,
): UIMessage[] {
  const trimmed = trimMessageCount(messages)
  let totalBytes = jsonBytes(trimmed)
  if (totalBytes <= targetBytes) return trimmed

  const result = trimmed.map(message => ({ ...message, parts: [...message.parts] }))
  const lastMessage = result[result.length - 1]
  const newestStepStart = lastMessage.role === 'assistant'
    ? lastMessage.parts.findLastIndex(part => part.type === 'step-start')
    : 0

  const older: Array<[message: UIMessage, partIndex: number]> = []
  const newest: Array<[message: UIMessage, partIndex: number]> = []
  for (const message of result) {
    message.parts.forEach((_, partIndex) => {
      const isNewest = message === lastMessage && partIndex >= newestStepStart
      ;(isNewest ? newest : older).push([message, partIndex])
    })
  }

  const passes = [
    { slots: older, shrink: summarizeToolResult, limit: targetBytes },
    { slots: older, shrink: omitToolResult, limit: targetBytes },
    { slots: older, shrink: omitFile, limit: targetBytes },
    { slots: newest, shrink: summarizeToolResult, limit: maxBytes },
    { slots: newest, shrink: omitToolResult, limit: maxBytes },
  ]
  for (const { slots, shrink, limit } of passes) {
    for (const [message, partIndex] of slots) {
      if (totalBytes <= limit) break
      const part = message.parts[partIndex]
      const smaller = shrink(part)
      if (smaller === part) continue
      const savedBytes = jsonBytes(part) - jsonBytes(smaller)
      if (savedBytes <= 0) continue
      message.parts[partIndex] = smaller
      totalBytes -= savedBytes
    }
  }
  return result
}
