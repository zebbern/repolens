import { DefaultChatTransport, type UIMessage } from 'ai'
import { toast } from 'sonner'
import { compactConversation, getConversationBudget } from './request-compactor'

/** The server's rate-limit window is 60 seconds, so a longer wait is not one of ours. */
const MAX_RETRY_WAIT_SECONDS = 65
const MAX_RATE_LIMIT_RETRIES = 3

export interface AgentTransportOptions {
  api: string
  /** Build the request fields that go with the messages. Defaults to the body given to `sendMessage`. */
  prepareContext?: () => Promise<Record<string, unknown>>
  /** Called before waiting for the server's rate limit to clear. Shows a toast by default. */
  onRateLimited?: (waitSeconds: number) => void
  /** Shown after the server's message when a request is too large. */
  tooLargeHint?: string
}

function showRateLimitToast(waitSeconds: number): void {
  toast.info(`Too many requests. Continuing in ${waitSeconds} seconds.`)
}

function getRetryAfterSeconds(response: Response): number | undefined {
  if (response.status !== 429) return undefined
  const seconds = Number(response.headers.get('Retry-After'))
  return seconds > 0 && seconds <= MAX_RETRY_WAIT_SECONDS ? seconds : undefined
}

function wait(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** The SDK shows the raw response text as the error, so unwrap our JSON error shape. */
async function toReadableError(response: Response, tooLargeHint: string | undefined): Promise<Response> {
  const text = await response.text()
  let message = text
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } }
    if (typeof parsed.error?.message === 'string') message = parsed.error.message
  } catch {
    // Not JSON: keep the text.
  }
  if (response.status === 413 && tooLargeHint) message = `${message}. ${tooLargeHint}`
  return new Response(message, { status: response.status, statusText: response.statusText })
}

/**
 * Transport for the chat, docs, and changelog agents. It keeps each request inside
 * the server's size limits and the model's context window, and waits out the
 * server's rate limit instead of ending the turn.
 */
export function createAgentTransport({
  api,
  prepareContext,
  onRateLimited = showRateLimitToast,
  tooLargeHint,
}: AgentTransportOptions): DefaultChatTransport<UIMessage> {
  return new DefaultChatTransport<UIMessage>({
    api,
    prepareSendMessagesRequest: async ({ messages, body }) => {
      const context = prepareContext ? await prepareContext() : body ?? {}
      return {
        body: { ...context, messages: compactConversation(messages, getConversationBudget(context)) },
      }
    },
    fetch: async (input, init) => {
      for (let attempt = 0; ; attempt++) {
        const response = await fetch(input, init)
        if (response.ok) return response

        const waitSeconds = getRetryAfterSeconds(response)
        if (waitSeconds === undefined || attempt >= MAX_RATE_LIMIT_RETRIES) {
          return toReadableError(response, tooLargeHint)
        }
        await response.body?.cancel()
        onRateLimited(waitSeconds)
        await wait(waitSeconds * 1000, init?.signal)
      }
    },
  })
}
