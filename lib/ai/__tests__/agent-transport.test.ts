import type { UIMessage } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAgentTransport, type AgentTransportOptions } from '../agent-transport'

const messages: UIMessage[] = [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Hi' }] }]

function rateLimited(retryAfter?: string): Response {
  return Response.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, {
    status: 429,
    headers: retryAfter ? { 'Retry-After': retryAfter } : {},
  })
}

function send(options: Partial<AgentTransportOptions> = {}, abortSignal?: AbortSignal) {
  return createAgentTransport({ api: '/api/chat', onRateLimited: vi.fn(), ...options }).sendMessages({
    chatId: 'chat', messageId: undefined, trigger: 'submit-message', messages, abortSignal, body: { model: 'from-body' },
  })
}

describe('createAgentTransport', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function sentBody(): Record<string, unknown> {
    return JSON.parse(fetchMock.mock.calls[0][1]?.body as string)
  }

  it('sends the messages with the body given to sendMessage, or with the prepared context', async () => {
    fetchMock.mockImplementation(async () => new Response('data: [DONE]\n\n'))
    await send()
    expect(sentBody()).toEqual({ model: 'from-body', messages })

    fetchMock.mockClear()
    await send({ prepareContext: async () => ({ model: 'prepared' }) })
    expect(sentBody()).toEqual({ model: 'prepared', messages })
  })

  it('waits for Retry-After and sends the request again', async () => {
    fetchMock.mockResolvedValueOnce(rateLimited('7')).mockResolvedValueOnce(new Response('data: [DONE]\n\n'))
    const onRateLimited = vi.fn()
    const request = send({ onRateLimited })

    await vi.advanceTimersByTimeAsync(6_900)
    expect(onRateLimited).toHaveBeenCalledExactlyOnceWith(7)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(100)
    await request
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after three waits', async () => {
    fetchMock.mockImplementation(async () => rateLimited('1'))
    const request = expect(send()).rejects.toThrow('Too many requests')
    await vi.advanceTimersByTimeAsync(10_000)
    await request
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it.each([undefined, 'soon', '3600'])('does not wait when Retry-After is %s', async retryAfter => {
    fetchMock.mockResolvedValue(rateLimited(retryAfter))
    await expect(send()).rejects.toThrow(/^Too many requests$/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops waiting when the user stops the turn', async () => {
    fetchMock.mockResolvedValue(rateLimited('30'))
    const controller = new AbortController()
    const request = expect(send({}, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(1_000)
    controller.abort()
    await request
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows the server message instead of raw JSON, with a hint for oversized requests', async () => {
    fetchMock.mockResolvedValue(Response.json(
      { error: { code: 'PAYLOAD_TOO_LARGE', message: 'AI request body exceeds the 2 MiB limit' } },
      { status: 413 },
    ))
    await expect(send({ tooLargeHint: 'Start a new chat.' }))
      .rejects.toThrow(/^AI request body exceeds the 2 MiB limit\. Start a new chat\.$/)

    fetchMock.mockResolvedValue(new Response('Bad gateway', { status: 502 }))
    await expect(send()).rejects.toThrow('Bad gateway')
  })
})
