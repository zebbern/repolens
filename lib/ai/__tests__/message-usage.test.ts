import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import { getConversationUsage, getMessageUsage, type ChatMessageMetadata } from '../message-usage'

function answer(metadata?: ChatMessageMetadata): UIMessage {
  return { id: 'a', role: 'assistant', parts: [], metadata }
}

const MILLION = 1_000_000

describe('getMessageUsage', () => {
  it('adds up all model calls and keeps the last one as the context size', () => {
    const usage = getMessageUsage(answer({
      model: 'claude-opus-5-5',
      steps: {
        0: { inputTokens: MILLION, outputTokens: 0 },
        1: { inputTokens: 2 * MILLION, outputTokens: 100_000 },
      },
    }))
    expect(usage).toMatchObject({ modelCalls: 2, inputTokens: 3 * MILLION, outputTokens: 100_000, contextTokens: 2_100_000 })
    expect(usage?.cost).toBeCloseTo(14)
  })

  it('prices each call on its own, so short calls never pay the long-request rate', () => {
    const steps = { 0: { inputTokens: 60_000, outputTokens: 0 }, 1: { inputTokens: 60_000, outputTokens: 0 } }
    expect(getMessageUsage(answer({ model: 'claude-haiku-5-5', steps }))?.cost).toBeCloseTo(0.012)
  })

  it('shows no cost for a model without a known price', () => {
    const steps = { 0: { inputTokens: 10, outputTokens: 5 } }
    expect(getMessageUsage(answer({ model: 'acme/unknown-1', steps }))).toMatchObject({ inputTokens: 10, cost: null })
    expect(getMessageUsage(answer({ steps }))).toMatchObject({ inputTokens: 10, cost: null })
  })

  it('returns null when no tokens were reported', () => {
    expect(getMessageUsage(answer())).toBeNull()
    expect(getMessageUsage(answer({ model: 'gpt-5.5', steps: { 0: { inputTokens: 0, outputTokens: 0 } } }))).toBeNull()
  })
})

describe('getConversationUsage', () => {
  const step = (inputTokens: number) => ({ 0: { inputTokens, outputTokens: 0 } })
  const opus = answer({ model: 'claude-opus-5-5', steps: step(MILLION) })
  const sonnet = answer({ model: 'claude-sonnet-5-5', steps: step(500_000) })

  it('adds the cost of every answer at its own price and takes the context size of the last', () => {
    expect(getConversationUsage([opus, sonnet, answer()])).toEqual({ contextTokens: 500_000, cost: 5 })
  })

  it('gives no total when the price of one answer is unknown', () => {
    const unknown = answer({ model: 'acme/unknown-1', steps: step(10) })
    expect(getConversationUsage([opus, unknown, sonnet]).cost).toBeNull()
  })
})
