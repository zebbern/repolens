import { describe, expect, it } from 'vitest'
import { estimateCost, getModelPricing } from '../token-cost'

describe('getModelPricing', () => {
  it.each([
    ['gpt-6.2-sol', 2, 10],
    ['gpt-5.4-mini-2026-03-17', 0.75, 4.5],
    ['gpt-4.1-2025-04-14', 2, 8],
    ['gpt-4o-mini', 0.15, 0.6],
    ['claude-opus-5-6', 4, 20],
    ['claude-opus-5', 5, 25],
    ['claude-opus-4-8', 5, 25],
    ['claude-opus-4-20250514', 15, 75],
    ['anthropic/claude-opus-4.6', 5, 25],
    ['claude-haiku-4-5-20251001', 1, 5],
    ['gemini-3.1-pro-preview', 2, 12],
    ['gemini-2.5-flash-lite', 0.1, 0.4],
    ['gemini-2.5-flash-preview-05-20', 0.3, 2.5],
    ['openai/gpt-5.1-chat-latest', 1.25, 10],
    ['anthropic/claude-3.7-sonnet:thinking', 3, 15],
  ])('prices %s', (model, input, output) => {
    expect(getModelPricing(model)).toMatchObject({ input, output })
  })

  it.each([
    'gpt-7', 'gpt-4', 'claude-opus-4-9', 'claude-sonnet-5-7', 'gemini-9-flash', 'constructor',
    'openai/o1-pro', 'gpt-5.1-codex-mini', 'gpt-4o-audio-preview', 'gemini-2.0-flash-lite', 'claude-opus-4.6-fast',
    'google/gemini-2.0-flash-exp:free',
  ])(
    'does not guess a price for %s',
    model => expect(getModelPricing(model)).toBeNull(),
  )
})

describe('estimateCost', () => {
  it('adds input and output', () => {
    expect(estimateCost('claude-sonnet-5-6', 100_000, 10_000)).toBeCloseTo(0.3)
  })

  it('uses the long-prompt rates above their threshold', () => {
    expect(estimateCost('claude-haiku-5-5', 100_000, 1_000)).toBeCloseTo(0.0105)
    expect(estimateCost('claude-haiku-5-5', 100_001, 1_000)).toBeCloseTo(0.0525)
  })

  it('returns null for an unknown model', () => {
    expect(estimateCost('some-unknown-model', 1, 1)).toBeNull()
  })
})
