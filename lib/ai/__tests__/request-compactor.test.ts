import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import { AI_REQUEST_LIMITS } from '@/lib/api/ai-request-limits'
import { parseUntrustedContext, serializeToolResult } from '../agent/prompt-context'
import { MAX_IMAGE_DATA_URL_CHARS, MAX_IMAGES } from '../image-attachment'
import { compactConversation, getConversationBudget } from '../request-compactor'

const SOURCE = 'export function run() {}\n'.repeat(2_000)
const step = { type: 'step-start' } as const

function read(id: string, content = SOURCE): UIMessage['parts'][number] {
  return {
    type: 'tool-readFile',
    toolCallId: id,
    state: 'output-available',
    input: { path: `${id}.ts` },
    output: serializeToolResult({ path: `${id}.ts`, content }),
  }
}

function user(id: string, ...parts: UIMessage['parts']): UIMessage {
  return { id, role: 'user', parts: [{ type: 'text', text: `Question ${id}` }, ...parts] }
}

function assistant(id: string, ...parts: UIMessage['parts']): UIMessage {
  return { id, role: 'assistant', parts }
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength

function outputData(message: UIMessage, partIndex: number): unknown {
  const part = message.parts[partIndex] as { output: string }
  return parseUntrustedContext(part.output)?.[0].data
}

describe('getConversationBudget', () => {
  it('leaves room for a full set of images beside the largest repository context', () => {
    const { maxBytes } = getConversationBudget({
      structuralIndex: 'x'.repeat(500_000),
      pinnedContext: 'x'.repeat(200_000),
      repoContext: { structure: 'x'.repeat(AI_REQUEST_LIMITS.structureChars) },
    })
    expect(MAX_IMAGES * MAX_IMAGE_DATA_URL_CHARS).toBeLessThan(maxBytes - 128 * 1024)
  })

  it('leaves room for the other request fields', () => {
    const small = getConversationBudget({ contextWindow: 10_000_000 })
    const large = getConversationBudget({ contextWindow: 10_000_000, structuralIndex: 'x'.repeat(1_000_000) })
    expect(small.maxBytes).toBeLessThan(AI_REQUEST_LIMITS.aggregateMessageBytes)
    expect(large.maxBytes + 1_000_000).toBeLessThan(AI_REQUEST_LIMITS.bodyBytes)
  })

  it('targets the model context window when it is smaller than the request limit', () => {
    const budget = getConversationBudget({ contextWindow: 128_000 })
    expect(budget.targetBytes).toBeLessThan(128_000 * 4)
    expect(budget.targetBytes).toBeLessThan(budget.maxBytes)
    expect(getConversationBudget({ contextWindow: 1_000_000 }).targetBytes).toBeGreaterThan(budget.targetBytes)
  })

  it('does not grow the history with a 1M window, because every tool call pays for it again', () => {
    const at200K = getConversationBudget({ contextWindow: 200_000 })
    expect(getConversationBudget({ contextWindow: 1_000_000 }).targetBytes).toBe(at200K.targetBytes)
  })

  it('never keeps less history for a larger window', () => {
    const structuralIndex = 'x'.repeat(300_000)
    const at200K = getConversationBudget({ contextWindow: 200_000, structuralIndex })
    expect(getConversationBudget({ contextWindow: 1_000_000, structuralIndex }).targetBytes)
      .toBeGreaterThan(at200K.targetBytes)
  })

  it('lets the newest results use more of the window than the history', () => {
    const budget = getConversationBudget({ contextWindow: 128_000 })
    expect(budget.stepBytes).toBeGreaterThan(budget.targetBytes)
    expect(budget.stepBytes).toBeLessThan(128_000 * 4)
  })

  it('keeps a usable minimum for very small models', () => {
    expect(getConversationBudget({ contextWindow: 4_000 }).targetBytes).toBeGreaterThanOrEqual(32 * 1024)
  })
})

describe('compactConversation', () => {
  const NO_LIMIT = 10_000_000
  const roomy = { targetBytes: NO_LIMIT, stepBytes: NO_LIMIT, maxBytes: NO_LIMIT }

  it('returns the same messages when they fit', () => {
    const messages = [user('1'), assistant('2', step, read('a'))]
    expect(compactConversation(messages, roomy)).toBe(messages)
  })

  it('summarizes the oldest results first, keeps the newest whole, and leaves the input alone', () => {
    const messages = [user('1'), assistant('2', step, read('a'), step, read('b'), step, read('c'))]
    const before = structuredClone(messages)
    const result = compactConversation(messages, { targetBytes: bytes(messages) - 1_000, stepBytes: NO_LIMIT, maxBytes: NO_LIMIT })

    expect(outputData(result[1], 1)).toEqual(expect.stringContaining('[compacted]'))
    expect(outputData(result[1], 1)).toEqual(expect.stringContaining('a.ts'))
    expect(result[1].parts.slice(2)).toEqual(messages[1].parts.slice(2))
    expect(messages).toEqual(before)
  })

  it('drops old results when summaries are not enough, but never the newest step', () => {
    const messages = [user('1'), assistant('2', step, read('a'), step, read('b'), step, read('c'), read('d'))]
    const result = compactConversation(messages, { targetBytes: 1, stepBytes: NO_LIMIT, maxBytes: NO_LIMIT })

    expect(outputData(result[1], 1)).toMatchObject({ omitted: true })
    expect(outputData(result[1], 3)).toMatchObject({ omitted: true })
    expect(result[1].parts.slice(4)).toEqual(messages[1].parts.slice(4))
  })

  it('shrinks the newest step only when the server would reject the request', () => {
    const messages = [user('1'), assistant('2', step, read('a'), read('b'), read('c'))]
    const maxBytes = Math.floor(bytes(messages) / 2)
    const result = compactConversation(messages, { targetBytes: maxBytes, stepBytes: NO_LIMIT, maxBytes })

    expect(bytes(result)).toBeLessThanOrEqual(maxBytes)
    expect(outputData(result[1], 3)).toMatchObject({ content: SOURCE })
  })

  it('removes attachments from earlier turns when nothing else is left to shrink', () => {
    const image = { type: 'file', mediaType: 'image/png', filename: 'ui.png', url: `data:image/png;base64,${'A'.repeat(50_000)}` } as const
    const messages = [user('1', image), assistant('2', step, { type: 'text', text: 'Seen' }), user('3', image)]
    const result = compactConversation(messages, { targetBytes: 30_000, stepBytes: NO_LIMIT, maxBytes: NO_LIMIT })

    expect(result[0].parts[1]).toEqual({ type: 'text', text: '[Attachment ui.png removed to save space]' })
    expect(result[2]).toEqual(messages[2])
  })

  it('keeps the attachment a running turn is about, and does not charge the model for its file size', () => {
    const image = { type: 'file', mediaType: 'image/png', filename: 'ui.png', url: `data:image/png;base64,${'A'.repeat(500_000)}` } as const
    const messages = [user('1', image), assistant('2', step, read('a'), step, read('b'))]
    expect(compactConversation(messages, { ...roomy, targetBytes: 200_000 })).toBe(messages)

    const squeezed = compactConversation(messages, { ...roomy, targetBytes: 1 })
    expect(squeezed[0]).toEqual(messages[0])
    expect(outputData(squeezed[1], 1)).toMatchObject({ omitted: true })
  })

  it('makes room for the request limit by removing earlier attachments first', () => {
    const image = { type: 'file', mediaType: 'image/png', filename: 'ui.png', url: `data:image/png;base64,${'A'.repeat(500_000)}` } as const
    const messages = [user('1', image), assistant('2', step, read('a')), user('3', image)]
    const result = compactConversation(messages, { ...roomy, maxBytes: 700_000 })
    expect(result[0].parts[1]).toMatchObject({ type: 'text' })
    expect(result.slice(1)).toEqual(messages.slice(1))
  })

  it('shrinks a single result that is above the limit for one part', () => {
    const huge = read('huge', 'export const line = 1\n'.repeat(60_000))
    expect(bytes(huge)).toBeGreaterThan(AI_REQUEST_LIMITS.toolPartBytes)
    const result = compactConversation([user('1'), assistant('2', step, huge, read('b'))], roomy)
    expect(bytes(result[1].parts[1])).toBeLessThan(AI_REQUEST_LIMITS.toolPartBytes)
    expect(outputData(result[1], 2)).toMatchObject({ content: SOURCE })
  })

  it('shrinks the newest step when the model could not read it', () => {
    const messages = [user('1'), assistant('2', step, read('a'), read('b'))]
    const stepBytes = bytes(messages) - 1_000
    const result = compactConversation(messages, { targetBytes: 1, stepBytes, maxBytes: NO_LIMIT })
    expect(bytes(result)).toBeLessThanOrEqual(stepBytes)
    expect(outputData(result[1], 2)).toMatchObject({ content: SOURCE })
  })

  it('drops the oldest whole turns above the message limit', () => {
    const messages = Array.from({ length: AI_REQUEST_LIMITS.messages + 3 }, (_, index) => (
      index % 2 === 0 ? user(String(index)) : assistant(String(index), { type: 'text', text: 'ok' })
    ))
    const result = compactConversation(messages, roomy)
    expect(result.length).toBeLessThanOrEqual(AI_REQUEST_LIMITS.messages)
    expect(result[0].role).toBe('user')
    expect(result.at(-1)).toBe(messages.at(-1))
  })
})
