import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { describe, expect, it } from 'vitest'
import { config } from '@/proxy'

const runsFor = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })

describe('proxy matcher', () => {
  it.each(['/', '/owner/repo', '/api-platform/core/blob/main/README.md', '/apify/crawlee/pull/1'])('runs for %s', (url) => {
    expect(runsFor(url)).toBe(true)
  })

  it.each(['/api/chat', '/api/auth/session', '/_next/static/chunk.js', '/favicon.ico'])('skips %s', (url) => {
    expect(runsFor(url)).toBe(false)
  })
})
