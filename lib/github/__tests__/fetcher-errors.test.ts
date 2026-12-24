import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock the parser module
vi.mock('../parser', () => ({
  buildRepoApiUrl: (owner: string, repo: string) =>
    `https://api.github.com/repos/${owner}/${repo}`,
  buildTreeApiUrl: vi.fn(),
  buildRawContentUrl: vi.fn(),
}))

// Mock the graphql module
vi.mock('../graphql', () => ({
  githubGraphQL: vi.fn(),
}))

// Mock global fetch
const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

import {
  fetchFileContent,
  fetchRepoMetadata,
  fetchRepoTree,
  fetchTags,
  GitHubResponseTooLargeError,
  MAX_FILE_RESPONSE_BYTES,
} from '../fetcher'
import { TREE_RESOLUTION_MAX_RESPONSE_BYTES } from '../tree-resolver'

describe('fetcher error messages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('throws with "add a GitHub token in Settings" for 404 responses', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
    })

    await expect(fetchRepoMetadata('owner', 'private-repo')).rejects.toThrow(
      'add a GitHub token in Settings',
    )
  })

  it('throws with "add a GitHub Personal Access Token in Settings" for rate-limit 403 responses', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({ 'X-RateLimit-Remaining': '0' }),
    })

    await expect(fetchRepoMetadata('owner', 'repo')).rejects.toThrow(
      'add a GitHub Personal Access Token in Settings',
    )
  })

  it('reports a 403 that is not a rate limit as forbidden, without GitHub\'s text', async () => {
    mockFetch.mockResolvedValueOnce(new Response(
      JSON.stringify({ message: 'Resource protected by organization SAML enforcement.' }),
      { status: 403, statusText: 'Forbidden', headers: { 'Content-Type': 'application/json' } },
    ))

    const error = await fetchRepoMetadata('owner', 'repo').catch((e: unknown) => e)

    expect(error).toMatchObject({
      name: 'GitHubError',
      kind: 'forbidden',
      upstreamStatus: 403,
      upstreamMessage: 'Resource protected by organization SAML enforcement.',
    })
    expect((error as Error).message).not.toContain('SAML')
  })

  it('does NOT mention "is public" in the 404 error message', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      statusText: 'Not Found',
    })

    await expect(fetchRepoMetadata('owner', 'repo')).rejects.not.toThrow(
      'is public',
    )
  })

  it('throws generic error for other status codes', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    })

    await expect(fetchRepoMetadata('owner', 'repo')).rejects.toThrow(
      'Failed to fetch repository',
    )
  })

  it('cancels a non-OK tree response before returning a partial result', async () => {
    const cancel = vi.fn()
    mockFetch.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ cancel }), {
      status: 404,
      statusText: 'Not Found',
    }))

    await expect(fetchRepoTree('owner', 'repo', 'main')).resolves.toMatchObject({ status: 'partial' })
    expect(cancel).toHaveBeenCalled()
  })

  it('cancels a non-OK file response before throwing', async () => {
    const cancel = vi.fn()
    mockFetch.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ cancel }), {
      status: 404,
      statusText: 'Not Found',
    }))

    await expect(fetchFileContent('owner', 'repo', 'main', 'src/missing.ts')).rejects.toThrow('File not found: src/missing.ts')
    expect(cancel).toHaveBeenCalled()
  })

  it('cancels non-OK metadata and shared-handler responses before throwing', async () => {
    const metadataCancel = vi.fn()
    const tagsCancel = vi.fn()
    mockFetch
      .mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ cancel: metadataCancel }), {
        status: 404,
        statusText: 'Not Found',
      }))
      .mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ cancel: tagsCancel }), {
        status: 403,
        statusText: 'Forbidden',
        headers: { 'X-RateLimit-Remaining': '0' },
      }))

    await expect(fetchRepoMetadata('owner', 'repo')).rejects.toThrow('Repository not found')
    await expect(fetchTags('owner', 'repo')).rejects.toThrow('Rate limit exceeded')
    expect(metadataCancel).toHaveBeenCalled()
    expect(tagsCancel).toHaveBeenCalled()
  })

  it('rejects a chunked file body over the size limit and cancels the upstream stream', async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_FILE_RESPONSE_BYTES))
        controller.enqueue(new Uint8Array(1))
      },
      cancel,
    })
    mockFetch.mockResolvedValueOnce(new Response(body, { status: 200 }))

    await expect(fetchFileContent('owner', 'repo', 'main', 'src/file.ts')).rejects.toBeInstanceOf(
      GitHubResponseTooLargeError,
    )
    expect(cancel).toHaveBeenCalled()
  })

  it('preserves the size error when stream cancellation rejects', async () => {
    const cancelError = new Error('upstream cancellation failed')
    const cancel = vi.fn(() => Promise.reject(cancelError))
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_FILE_RESPONSE_BYTES))
        controller.enqueue(new Uint8Array(1))
      },
      cancel,
    })
    mockFetch.mockResolvedValueOnce(new Response(body, { status: 200 }))

    await expect(fetchFileContent('owner', 'repo', 'main', 'src/file.ts')).rejects.toBeInstanceOf(
      GitHubResponseTooLargeError,
    )
    expect(cancel).toHaveBeenCalled()
  })

  it('cancels a declared oversized file body before rejecting', async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({ cancel })
    mockFetch.mockResolvedValueOnce(new Response(body, {
      status: 200,
      headers: { 'Content-Length': String(MAX_FILE_RESPONSE_BYTES + 1) },
    }))

    await expect(fetchFileContent('owner', 'repo', 'main', 'src/file.ts')).rejects.toBeInstanceOf(
      GitHubResponseTooLargeError,
    )
    expect(cancel).toHaveBeenCalled()
  })

  it('cancels an oversized declared tree body and reads the root folder instead', async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({ cancel })
    mockFetch.mockResolvedValueOnce(new Response(body, {
      status: 200,
      headers: { 'Content-Length': String(TREE_RESOLUTION_MAX_RESPONSE_BYTES + 1) },
    }))
    mockFetch.mockResolvedValueOnce(Response.json({
      sha: 'root', tree: [{ path: 'a.ts', mode: '100644', type: 'blob', sha: 'a' }], truncated: false,
    }))

    const result = await fetchRepoTree('owner', 'repo', 'main')

    expect(result).toMatchObject({ status: 'complete', requestCount: 2, tree: [{ path: 'a.ts' }] })
    expect(cancel).toHaveBeenCalled()
  })

  it('lists a tree that GitHub cut off through Git, and logs when that fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sha = 'a'.repeat(40)
    const file = { path: 'a.ts', mode: '100644', type: 'blob' as const, sha: 'a' }
    mockFetch.mockImplementation(async () => Response.json({ sha, tree: [], truncated: true }))
    const fetchGitTree = vi.fn().mockResolvedValue({ tree: { sha, tree: [file], truncated: false }, bytes: 1 })

    await expect(fetchRepoTree('owner', 'repo', 'main', { token: 'secret', fetchGitTree }))
      .resolves.toMatchObject({ status: 'complete', requestCount: 2, tree: [file] })
    expect(fetchGitTree).toHaveBeenCalledWith('owner', 'repo', sha, { token: 'secret', signal: expect.any(AbortSignal) })
    expect(warn).not.toHaveBeenCalled()

    fetchGitTree.mockRejectedValue(new Error('Git is down'))
    await fetchRepoTree('owner', 'repo', 'main', { token: 'secret', fetchGitTree })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
