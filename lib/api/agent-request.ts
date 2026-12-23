import { isToolUIPart, type ToolSet, type UIMessage } from 'ai'
import type { CallOptions } from '@/lib/ai/agent/options'
import { listSkillsResult, loadSkillResult } from '@/lib/ai/skills'
import { SKILL_ID_SCHEMA } from '@/lib/ai/skills/types'
import { parseUntrustedContext, serializeToolResult } from '@/lib/ai/agent/prompt-context'
import {
  malformedRequest,
  TRUSTED_SERVER_TOOL_NAMES,
  validateBoundedUIMessages,
  type AIRequestResult,
} from './ai-request'
import { applyRateLimit } from './rate-limit'

/**
 * Tools run in the browser, so every tool call sends one more request for the same
 * turn. This ceiling covers all of them and is checked before the body is read.
 */
export const AGENT_REQUEST_LIMIT = { limit: 120, windowMs: 60_000 } as const

/** New turns: a question, a generated document, or a changelog. */
export const AGENT_TURN_LIMIT = { limit: 10, windowMs: 60_000 } as const

export interface AdmittedAgentTurn {
  messages: UIMessage[]
  turn: NonNullable<CallOptions['turn']>
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
)

/**
 * Accept the tool calls that the AI SDK itself rejected in an earlier step.
 *
 * It reports a call with invalid input as a failed part with plain error text, and a
 * call to an unknown tool as a `dynamic-tool` part. The strict validation refuses both,
 * which would end the conversation, so the first is labelled as untrusted data and the
 * second is dropped.
 */
function normalizeRejectedToolCalls(rawMessages: unknown): unknown {
  if (!Array.isArray(rawMessages)) return rawMessages
  return rawMessages.map((message: unknown) => {
    if (!isRecord(message) || message.role !== 'assistant' || !Array.isArray(message.parts)) return message
    return {
      ...message,
      parts: message.parts.flatMap((part: unknown) => {
        if (!isRecord(part) || part.state !== 'output-error' || typeof part.type !== 'string') return [part]
        if (part.type === 'dynamic-tool') return []
        if (!part.type.startsWith('tool-') || typeof part.errorText !== 'string') return [part]
        if (parseUntrustedContext(part.errorText)) return [part]
        return [{ ...part, errorText: serializeToolResult({ error: part.errorText }) }]
      }),
    }
  })
}

/**
 * Make replayed tool parts safe to send to a model.
 *
 * Calls without a result are dropped: they are left behind when the user stops a
 * turn, and providers reject a conversation that contains one.
 *
 * Control tools (`discoverSkills`, `loadSkill`) run on the server, but their
 * results come back through the browser on every later request of the turn. A
 * replayed output is never trusted: only the skill ID survives, and the output is
 * rebuilt from the server's own registry.
 */
function sanitizeToolParts(messages: UIMessage[]): { messages: UIMessage[]; restoredSkillIds: string[] } {
  const restoredSkillIds = new Set<string>()

  const sanitized = messages.map(message => ({
    ...message,
    parts: message.parts.flatMap((part): UIMessage['parts'] => {
      if (part.type === 'dynamic-tool' || !isToolUIPart(part)) return [part]
      if (part.state === 'input-streaming' || part.state === 'input-available') return []
      if (!TRUSTED_SERVER_TOOL_NAMES.has(part.type.slice(5))) {
        if (part.state !== 'output-error' || part.input !== undefined) return [part]
        // Providers accept only an object, and rejected input can be any text.
        return [{ ...part, input: isRecord(part.rawInput) ? part.rawInput : {} }]
      }
      if (message.role !== 'assistant' || part.state !== 'output-available') return []

      const call = {
        type: part.type,
        toolCallId: part.toolCallId,
        state: 'output-available' as const,
        // Providers such as Gemini reject a replayed call without its signature.
        ...(part.callProviderMetadata && { callProviderMetadata: part.callProviderMetadata }),
      }
      if (part.type === 'tool-discoverSkills') {
        return [{ ...call, input: {}, output: listSkillsResult() }]
      }

      const skillId = SKILL_ID_SCHEMA.safeParse((part.input as { skillId?: unknown } | undefined)?.skillId)
      if (!skillId.success) return []
      const output = loadSkillResult(skillId.data)
      if (!('error' in output)) restoredSkillIds.add(output.id)
      return [{ ...call, input: { skillId: skillId.data }, output }]
    }),
  })).filter(message => message.parts.length > 0)

  return { messages: sanitized, restoredSkillIds: [...restoredSkillIds] }
}

/**
 * Validate the conversation of an agent request, charge the turn limit, and work out
 * how far the turn has come.
 *
 * The first request of a turn ends with a user message. Later ones end with the
 * same, growing assistant message, and only return tool results, so they are not
 * charged as new turns. Each model step has added one `step-start` part to it.
 */
export async function admitAgentTurn(
  request: Request,
  bucket: string,
  rawMessages: unknown,
  tools: ToolSet,
): Promise<AIRequestResult<AdmittedAgentTurn>> {
  const validated = await validateBoundedUIMessages(normalizeRejectedToolCalls(rawMessages), tools)
  if (!validated.success) return validated

  const { messages, restoredSkillIds } = sanitizeToolParts(validated.data)
  const lastMessage = messages.at(-1)
  if (!lastMessage) {
    return malformedRequest('AI messages cannot contain only unfinished or invalid tool calls')
  }

  const isContinuation = lastMessage.role === 'assistant'
  if (!isContinuation) {
    const rateLimited = applyRateLimit(request, { bucket: `${bucket}#turns`, ...AGENT_TURN_LIMIT })
    if (rateLimited) return { success: false, response: rateLimited }
  }

  const completedSteps = isContinuation
    ? lastMessage.parts.filter(part => part.type === 'step-start').length
    : 0
  return { success: true, data: { messages, turn: { completedSteps, restoredSkillIds } } }
}
