import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockFetchRepoTree = vi.fn()

vi.mock('@/lib/api/github-cache', () => ({
  withGitHubCachePolicy: (handler: (request: Request, token?: string) => Promise<Response>) => (
    (request: Request) => handler(request, undefined)
  ),
}))
vi.mock('@/lib/github/fetcher', () => ({
  fetchRepoTree: (...args: unknown[]) => mockFetchRepoTree(...args),
}))
vi.mock('@/lib/api/error', () => ({
  apiError: (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status }),
}))

import { _resetStore } from '@/lib/api/rate-limit'
import { MAX_COMPARISON_REPOS } from '@/types/comparison'
import { fetchGitTree } from '@/lib/github/git-tree'
import { GET, TREE_ROUTE_RATE_COST } from '../route'

describe('GET /api/github/tree', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    _resetStore()
    mockFetchRepoTree.mockResolvedValue({ status: 'complete', sha: 'root', tree: [], truncated: false, requestCount: 1 })
  })

  const loadTree = () => GET(new NextRequest('http://localhost/api/github/tree?owner=acme&name=repo'))
  const statuses = async (responses: Promise<Response>[]) => (await Promise.all(responses)).map(res => res.status)

  it('lets Compare load all of its repositories at the same time', async () => {
    const loads = Array.from({ length: MAX_COMPARISON_REPOS }, loadTree)
    expect(await statuses(loads)).toEqual(loads.map(() => 200))
  })

  it('can list a very large tree through Git', async () => {
    await loadTree()
    expect(mockFetchRepoTree).toHaveBeenCalledWith('acme', 'repo', 'HEAD', expect.objectContaining({ fetchGitTree }))
  })

  it('charges only the upstream requests a tree needed', async () => {
    for (let i = 0; i < 100; i++) expect((await loadTree()).status).toBe(200)
  })

  it('keeps the full charge for trees that used the whole request budget', async () => {
    mockFetchRepoTree.mockResolvedValue({
      status: 'complete', sha: 'root', tree: [], truncated: false, requestCount: TREE_ROUTE_RATE_COST,
    })
    for (let i = 0; i < MAX_COMPARISON_REPOS; i++) expect((await loadTree()).status).toBe(200)

    const blocked = await loadTree()
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
  })

  const partial = (reasons: string[]) => ({
    status: 'partial', sha: 'root', tree: [], truncated: true, requestCount: 1, reasons,
    failedSubtrees: ['.'], failureDetails: reasons.map(reason => ({ path: '.', reason, message: 'x' })),
  })

  it.each([['fetch-failed'], ['time-budget-exceeded']])(
    'keeps a partial tree caused by %s out of the CDN cache',
    async (reason) => {
      mockFetchRepoTree.mockResolvedValue(partial([reason]))

      const res = await GET(new NextRequest('http://localhost/api/github/tree?owner=acme&name=repo'))

      expect(res.status).toBe(200)
      expect(res.headers.get('CDN-Cache-Control')).toBe('no-store')
    },
  )

  it('leaves complete trees and request-budget partials to the default cache policy', async () => {
    const complete = await GET(new NextRequest('http://localhost/api/github/tree?owner=acme&name=repo'))
    mockFetchRepoTree.mockResolvedValue(partial(['request-budget-exceeded']))
    const budget = await GET(new NextRequest('http://localhost/api/github/tree?owner=acme&name=repo'))

    expect(complete.headers.get('CDN-Cache-Control')).toBeNull()
    expect(budget.headers.get('CDN-Cache-Control')).toBeNull()
  })

  it('propagates caller cancellation instead of returning a 500 response', async () => {
    const reason = new DOMException('Client disconnected', 'AbortError')
    mockFetchRepoTree.mockRejectedValue(reason)
    const controller = new AbortController()
    const request = new (await import('next/server')).NextRequest(
      'http://localhost/api/github/tree?owner=acme&name=repo',
      { signal: controller.signal },
    )
    controller.abort(reason)

    await expect(GET(request)).rejects.toMatchObject({ name: 'AbortError' })
  })
})
