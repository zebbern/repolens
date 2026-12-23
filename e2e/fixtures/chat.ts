import type { Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'

const MODEL = { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', contextLength: 1_000_000 }

/** Select a model with a stored key, so the chat accepts questions. */
export async function installChatModel(page: Page): Promise<void> {
  await page.addInitScript(model => {
    const key = (value: string, isValid: boolean | null) => ({ key: value, isValid, lastValidated: null })
    localStorage.setItem('codedoc-api-keys', JSON.stringify({
      openai: key('', null), google: key('', null), openrouter: key('', null), anthropic: key('e2e-placeholder', true),
    }))
    localStorage.setItem('codedoc-selected-model', JSON.stringify(model))
  }, MODEL)
  await page.route('**/api/models/**', route => route.fulfill({ json: { models: [MODEL] } }))
}

type StreamPart = Record<string, unknown> & { type: string }

/** Answer the chat route with one scripted model call per request. Returns the request bodies. */
export async function installChatReplies(page: Page, replies: StreamPart[][]): Promise<string[]> {
  const bodies: string[] = []
  await page.route('**/api/chat', async route => {
    bodies.push(route.request().postData() ?? '')
    const parts = [
      { type: 'start' },
      { type: 'start-step' },
      ...replies[bodies.length - 1],
      { type: 'finish-step' },
      { type: 'finish' },
    ]
    await route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
      body: [...parts.map(part => JSON.stringify(part)), '[DONE]'].map(data => `data: ${data}\n\n`).join(''),
    })
  })
  return bodies
}

/** A PNG of random pixels, which no format compresses well. */
export function noisePng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const frame = Buffer.alloc(8)
    frame.writeUInt32BE(data.length, 0)
    frame.writeUInt32BE(crc32(body), 4)
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), randomBytes(width * 3)])))
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
