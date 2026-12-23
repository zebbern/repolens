import { describe, it, expect } from 'vitest'
import { getModelContextWindow, getMaxIndexBytesForModel } from '../providers'

// ---------------------------------------------------------------------------
// getModelContextWindow
// ---------------------------------------------------------------------------

describe('getModelContextWindow', () => {
  it('returns 128000 for gpt-4o', () => {
    expect(getModelContextWindow('gpt-4o')).toBe(128_000)
  })

  it('returns 1048576 for gemini-2.0-flash', () => {
    expect(getModelContextWindow('gemini-2.0-flash')).toBe(1_048_576)
  })

  it('returns 200000 for claude-sonnet-4', () => {
    expect(getModelContextWindow('claude-sonnet-4')).toBe(200_000)
  })

  it('fuzzy-matches model IDs containing known keys', () => {
    // e.g. a dated variant of gpt-4o
    expect(getModelContextWindow('gpt-4o-2024-01-01')).toBe(128_000)
  })

  it('fuzzy-matches gemini variants', () => {
    expect(getModelContextWindow('gemini-2.5-flash-preview')).toBe(1_048_576)
  })

  it('returns 128000 default for unknown model', () => {
    expect(getModelContextWindow('some-unknown-model')).toBe(128_000)
  })

  it.each([
    ['gpt-4-0613', 8_192],
    ['gpt-4.1', 1_047_576],
    ['gpt-4.1-mini-2025-04-14', 1_047_576],
    ['gpt-5.4', 1_050_000],
    ['gpt-5.4-mini', 400_000],
    ['gpt-6.2-sol', 1_050_000],
    ['gpt-6-luna', 1_050_000],
    ['claude-sonnet-4-20250514', 200_000],
    ['claude-sonnet-4-5-20250929', 200_000],
    ['claude-sonnet-4-6', 1_000_000],
    ['anthropic/claude-opus-4.8', 1_000_000],
    ['anthropic/claude-opus-4.5', 200_000],
    ['claude-haiku-4-5-20251001', 200_000],
    ['claude-haiku-5-5', 1_000_000],
    ['anthropic/claude-3.5-sonnet', 200_000],
    ['gemini-4-neon', 1_048_576],
    ['gemini-1.5-pro-002', 2_097_152],
  ])('knows %s', (model, tokens) => {
    expect(getModelContextWindow(model)).toBe(tokens)
  })

  it('prefers the size the provider reported', () => {
    expect(getModelContextWindow('gpt-4o', 64_000)).toBe(64_000)
    expect(getModelContextWindow('some-unknown-model', 32_768)).toBe(32_768)
  })

  it.each([0, -1, 1.5, Number.NaN])('ignores a reported size of %s', reported => {
    expect(getModelContextWindow('gpt-4o', reported)).toBe(128_000)
  })
})

// ---------------------------------------------------------------------------
// getMaxIndexBytesForModel
// ---------------------------------------------------------------------------

describe('getMaxIndexBytesForModel', () => {
  it('follows the reported context window', () => {
    expect(getMaxIndexBytesForModel('gpt-4o')).toBe(76_800)
    expect(getMaxIndexBytesForModel('gpt-4o', 200_000)).toBe(120_000)
  })

  it('returns higher limit for large-context models than small-context models', () => {
    const geminiLimit = getMaxIndexBytesForModel('gemini-2.0-flash') // 1M context
    const gpt4Limit = getMaxIndexBytesForModel('gpt-4')             // 8K context
    expect(geminiLimit).toBeGreaterThan(gpt4Limit)
  })

  it('stays well below the 500,000 characters the AI routes accept', () => {
    expect(getMaxIndexBytesForModel('gemini-1.5-pro')).toBe(200_000)
    expect(getMaxIndexBytesForModel('unknown', 100_000_000)).toBe(200_000)
  })

  it('returns a positive value for unknown models', () => {
    const limit = getMaxIndexBytesForModel('unknown-model')
    expect(limit).toBeGreaterThan(0)
  })
})
