import type { TextStreamPart, ToolSet, UIMessage } from 'ai'
import { estimateCost } from './token-cost'

/** Tokens of one model call. */
export interface StepUsage {
  inputTokens: number
  outputTokens: number
}

/** What the chat route attaches to an assistant message. */
export interface ChatMessageMetadata {
  model?: string
  /** Usage of each model call, by its step number in the turn. */
  steps?: Record<string, StepUsage>
}

/**
 * Build the `messageMetadata` callback for one request of a turn.
 *
 * Tools run in the browser, so a turn is spread over several requests, and the SDK merges
 * the metadata of all of them into one message. A key per step keeps every model call;
 * a total under a fixed key would be replaced by the total of the last request.
 */
export function createStepUsageReporter(model: string, completedSteps: number) {
  let step = completedSteps
  return ({ part }: { part: TextStreamPart<ToolSet> }): ChatMessageMetadata | undefined => {
    if (part.type !== 'finish-step') return undefined
    const { inputTokens = 0, outputTokens = 0 } = part.usage
    return { model, steps: { [step++]: { inputTokens, outputTokens } } }
  }
}

export interface MessageUsage extends StepUsage {
  model?: string
  modelCalls: number
  /** Tokens of the last model call: how full the context window is. */
  contextTokens: number
  /** USD, or null when the model's price is unknown. */
  cost: number | null
}

/** Add up the model calls behind one message. Null when it reported no tokens. */
export function getMessageUsage(message: UIMessage): MessageUsage | null {
  const { model, steps } = (message.metadata ?? {}) as ChatMessageMetadata
  const calls = Object.values(steps ?? {})
  const usage: MessageUsage = {
    model, inputTokens: 0, outputTokens: 0, modelCalls: calls.length, contextTokens: 0, cost: model ? 0 : null,
  }
  for (const { inputTokens, outputTokens } of calls) {
    usage.inputTokens += inputTokens
    usage.outputTokens += outputTokens
    usage.contextTokens = inputTokens + outputTokens
    // Priced one by one, because some models charge more for a long request.
    const cost = model ? estimateCost(model, inputTokens, outputTokens) : null
    usage.cost = usage.cost === null || cost === null ? null : usage.cost + cost
  }
  return usage.inputTokens + usage.outputTokens > 0 ? usage : null
}

/** Cost of a whole conversation, and how full the context window is after its last answer. */
export function getConversationUsage(messages: UIMessage[]): Pick<MessageUsage, 'contextTokens' | 'cost'> {
  const total: Pick<MessageUsage, 'contextTokens' | 'cost'> = { contextTokens: 0, cost: 0 }
  for (const message of messages) {
    const usage = getMessageUsage(message)
    if (!usage) continue
    total.contextTokens = usage.contextTokens
    // A sum without one of the answers would look like the full price.
    total.cost = total.cost === null || usage.cost === null ? null : total.cost + usage.cost
  }
  return total
}
