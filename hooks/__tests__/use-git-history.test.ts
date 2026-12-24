import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

// ---------------------------------------------------------------------------
// Mock GitHub client functions
// ---------------------------------------------------------------------------

const mockFetchBlame = vi.fn()
const mockFetchCommits = vi.fn()
const mockFetchFileCommits = vi.fn()
const mockFetchCommitDetail = vi.fn()

vi.mock('@/lib/github/client', () => ({
  fetchBlameViaProxy: (...args: unknown[]) => mockFetchBlame(...args),
  fetchCommitsViaProxy: (...args: unknown[]) => mockFetchCommits(...args),
  fetchFileCommitsViaProxy: (...args: unknown[]) => mockFetchFileCommits(...args),
  fetchCommitDetailViaProxy: (...args: unknown[]) => mockFetchCommitDetail(...args),
  fetchFileViaProxy: vi.fn(),
}))

import { useGitHistory } from '../use-git-history'
import { GitHubError } from '@/lib/github/errors'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCommit(sha: string) {
  return {
    sha,
    message: `commit ${sha}`,
    authorName: 'Alice',
    authorEmail: 'alice@test.com',
    authorDate: '2024-06-15T10:00:00Z',
    committerName: 'Alice',
    committerDate: '2024-06-15T10:00:00Z',
    url: `https://github.com/o/r/commit/${sha}`,
    authorLogin: 'alice',
    authorAvatarUrl: null,
    parents: [{ sha: 'parent' }],
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useGitHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('suppresses success, error, and loading commits after the repository session changes', async () => {
    const sessionA = { id: 1, signal: new AbortController().signal }
    const sessionB = { id: 2, signal: new AbortController().signal }
    let current = sessionA
    let resolve!: (value: ReturnType<typeof makeCommit>[]) => void
    mockFetchCommits.mockReturnValue(new Promise(done => { resolve = done }))
    const { result, rerender } = renderHook(
      ({ session }) => useGitHistory(session, candidate => candidate === current),
      { initialProps: { session: sessionA } },
    )

    let pending!: Promise<void>
    act(() => { pending = result.current.fetchCommits('owner', 'repo') })
    current = sessionB
    rerender({ session: sessionB })
    resolve([makeCommit('stale')])
    await act(async () => pending)

    expect(result.current.commits).toEqual([])
    expect(result.current.error).toBeNull()
  })

  it('keeps the newest commit-detail response when SHA requests overlap', async () => {
    let resolveOld!: (value: unknown) => void
    let resolveNew!: (value: unknown) => void
    mockFetchCommitDetail
      .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
      .mockReturnValueOnce(new Promise(resolve => { resolveNew = resolve }))
    const { result } = renderHook(() => useGitHistory())

    let oldRequest!: Promise<void>
    act(() => { oldRequest = result.current.fetchCommitDetail('owner', 'repo', 'oldsha') })
    const oldSignal = mockFetchCommitDetail.mock.calls[0][3]?.signal
    let newRequest!: Promise<void>
    act(() => { newRequest = result.current.fetchCommitDetail('owner', 'repo', 'newsha') })

    expect(oldSignal).toBeInstanceOf(AbortSignal)
    expect(oldSignal?.aborted).toBe(true)

    resolveNew({ sha: 'newsha', files: [] })
    await act(async () => { await newRequest })
    resolveOld({ sha: 'oldsha', files: [] })
    await act(async () => { await oldRequest })

    expect(result.current.selectedCommit?.sha).toBe('newsha')
    expect(result.current.isLoading).toBe(false)
  })

  it('returns initial empty state', () => {
    const { result } = renderHook(() => useGitHistory())

    expect(result.current.viewMode).toBe('timeline')
    expect(result.current.blameData).toBeNull()
    expect(result.current.commits).toEqual([])
    expect(result.current.fileCommits).toEqual([])
    expect(result.current.selectedCommit).toBeNull()
    expect(result.current.isLoading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.hasMore).toBe(false)
  })

  it('fetchCommits sets commits', async () => {
    const data = [makeCommit('a'), makeCommit('b')]
    mockFetchCommits.mockResolvedValue(data)

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })

    expect(result.current.commits).toEqual(data)
    expect(result.current.isLoading).toBe(false)
    expect(mockFetchCommits.mock.calls[0][2]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('fetchBlame sets blameData', async () => {
    const blameData = {
      ranges: [{ startingLine: 1, endingLine: 5, age: 2, commit: { oid: 'x', abbreviatedOid: 'x', message: 'm', messageHeadline: 'm', committedDate: '2024-01-01', url: '', author: null } }],
      isTruncated: false,
      byteSize: 100,
    }
    mockFetchBlame.mockResolvedValue(blameData)

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchBlame('owner', 'repo', 'main', 'src/index.ts')
    })

    expect(result.current.blameData).toEqual(blameData)
    expect(result.current.isLoading).toBe(false)
    expect(mockFetchBlame.mock.calls[0][4]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('fetchBlame surfaces auth error message', async () => {
    mockFetchBlame.mockRejectedValue(new GitHubError('unauthorized', { resource: 'blame' }))

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchBlame('owner', 'repo', 'main', 'src/index.ts')
    })

    expect(result.current.error).toContain('Login required')
    expect(result.current.blameData).toBeNull()
  })

  it('decides the login prompt from the error kind, not its wording', async () => {
    // A message with no "auth" in it, then auth wording on an untyped error.
    mockFetchBlame.mockRejectedValueOnce(new GitHubError('unauthorized', { resource: 'repository' }))
    mockFetchBlame.mockRejectedValueOnce(new Error('Authentication required to fetch blame data'))
    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchBlame('owner', 'repo', 'main', 'src/index.ts')
    })
    expect(result.current.error).toContain('Login required')

    await act(async () => {
      await result.current.fetchBlame('owner', 'repo', 'main', 'src/other.ts')
    })
    expect(result.current.error).toBe('Authentication required to fetch blame data')
  })

  it('fetchCommitDetail sets selectedCommit and switches to commit-detail view', async () => {
    const detail = {
      sha: 'abc',
      message: 'feat: new',
      authorName: 'Alice',
      authorEmail: 'alice@test.com',
      authorDate: '2024-06-15T10:00:00Z',
      committerName: 'Alice',
      committerDate: '2024-06-15T10:00:00Z',
      url: '',
      authorLogin: 'alice',
      authorAvatarUrl: null,
      parents: [],
      stats: { additions: 10, deletions: 5, total: 15 },
      files: [],
    }
    mockFetchCommitDetail.mockResolvedValue(detail)

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommitDetail('owner', 'repo', 'abc')
    })

    expect(result.current.selectedCommit).toEqual(detail)
    expect(result.current.viewMode).toBe('commit-detail')
    expect(mockFetchCommitDetail.mock.calls[0][3]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('setViewMode changes viewMode', () => {
    const { result } = renderHook(() => useGitHistory())

    act(() => {
      result.current.setViewMode('blame')
    })

    expect(result.current.viewMode).toBe('blame')
  })

  it('reset clears all state', async () => {
    const data = [makeCommit('a')]
    mockFetchCommits.mockResolvedValue(data)

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })
    expect(result.current.commits).toHaveLength(1)

    act(() => {
      result.current.reset()
    })

    expect(result.current.commits).toEqual([])
    expect(result.current.viewMode).toBe('timeline')
    expect(result.current.blameData).toBeNull()
    expect(result.current.selectedCommit).toBeNull()
    expect(result.current.error).toBeNull()
  })

  // ---- Error paths --------------------------------------------------------

  it('fetchCommits sets error when the fetcher rejects', async () => {
    mockFetchCommits.mockRejectedValue(new Error('Network timeout'))

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })

    expect(result.current.error).toBe('Network timeout')
    expect(result.current.commits).toEqual([])
    expect(result.current.isLoading).toBe(false)
  })

  it('fetchCommits sets fallback error for non-Error rejections', async () => {
    mockFetchCommits.mockRejectedValue('some string error')

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })

    expect(result.current.error).toBe('Failed to load commits')
  })

  it('fetchBlame sets generic error for non-auth failures', async () => {
    mockFetchBlame.mockRejectedValue(new Error('Server error'))

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchBlame('owner', 'repo', 'main', 'src/index.ts')
    })

    expect(result.current.error).toBe('Server error')
    expect(result.current.error).not.toContain('Login required')
  })

  it('fetchCommitDetail sets error on failure', async () => {
    mockFetchCommitDetail.mockRejectedValue(new Error('Not found'))

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommitDetail('owner', 'repo', 'bad-sha')
    })

    expect(result.current.error).toBe('Not found')
    expect(result.current.selectedCommit).toBeNull()
    expect(result.current.isLoading).toBe(false)
  })

  // ---- fetchFileHistory ---------------------------------------------------

  it('fetchFileHistory sets fileCommits on success', async () => {
    const data = [makeCommit('f1'), makeCommit('f2')]
    mockFetchFileCommits.mockResolvedValue(data)

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchFileHistory('owner', 'repo', 'src/index.ts')
    })

    expect(result.current.fileCommits).toEqual(data)
    expect(result.current.isLoading).toBe(false)
  })

  it('fetchFileHistory sets error on failure', async () => {
    mockFetchFileCommits.mockRejectedValue(new Error('Rate limited'))

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchFileHistory('owner', 'repo', 'path')
    })

    expect(result.current.error).toBe('Rate limited')
    expect(result.current.fileCommits).toEqual([])
  })

  // ---- loadMoreCommits ----------------------------------------------------

  it('loadMoreCommits does nothing when commits array is empty', async () => {
    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.loadMoreCommits('owner', 'repo')
    })

    expect(mockFetchCommits).not.toHaveBeenCalled()
  })

  it('loadMoreCommits does nothing when hasMore is false', async () => {
    // Load fewer than PER_PAGE commits so hasMore remains false
    mockFetchCommits.mockResolvedValue([makeCommit('a')])

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })
    expect(result.current.hasMore).toBe(false)

    mockFetchCommits.mockClear()

    await act(async () => {
      await result.current.loadMoreCommits('owner', 'repo')
    })

    expect(mockFetchCommits).not.toHaveBeenCalled()
  })

  /** Answers like GitHub: page `page` of the history of `sha`. */
  function serveHistory(histories: Record<string, string[]>) {
    return (_owner: string, _name: string, opts: { sha?: string; perPage: number; page?: number }) => {
      const start = ((opts.page ?? 1) - 1) * opts.perPage
      return Promise.resolve((histories[opts.sha ?? 'HEAD'] ?? []).slice(start, start + opts.perPage).map(makeCommit))
    }
  }

  const shas = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `c${from + i}`)

  it('loadMoreCommits lists commits that the last listed commit does not descend from', async () => {
    // c31 is on a parallel branch, so it is in the history of c1 but not of c30.
    const history = shas(1, 65)
    mockFetchCommits.mockImplementation(serveHistory({
      HEAD: history,
      c1: history,
      c30: history.slice(29).filter(sha => sha !== 'c31'),
    }))
    const { result } = renderHook(() => useGitHistory())

    await act(() => result.current.fetchCommits('owner', 'repo'))
    await act(() => result.current.loadMoreCommits('owner', 'repo'))
    expect(result.current.commits.map(commit => commit.sha)).toEqual(shas(1, 60))
    expect(result.current.hasMore).toBe(true)

    await act(() => result.current.loadMoreCommits('owner', 'repo'))
    expect(result.current.commits.map(commit => commit.sha)).toEqual(shas(1, 65))
    expect(result.current.hasMore).toBe(false)
  })

  it('loadMoreCommits is not shifted by a commit pushed since the first page', async () => {
    const history = shas(1, 40)
    mockFetchCommits.mockImplementation(serveHistory({ main: history, c1: history }))
    const { result } = renderHook(() => useGitHistory())
    await act(() => result.current.fetchCommits('owner', 'repo', { ref: 'main' }))

    mockFetchCommits.mockImplementation(serveHistory({ main: ['pushed', ...history], c1: history }))
    await act(() => result.current.loadMoreCommits('owner', 'repo'))

    expect(result.current.commits.map(commit => commit.sha)).toEqual(history)
  })

  it('loadMoreCommits continues after hydrated commits', async () => {
    const history = shas(1, 70)
    mockFetchCommits.mockImplementation(serveHistory({ c1: history }))
    const { result } = renderHook(() => useGitHistory())

    act(() => result.current.hydrateCommits({ commits: shas(1, 60).map(makeCommit), hasMore: true }))
    await act(() => result.current.loadMoreCommits('owner', 'repo'))

    expect(result.current.commits.map(commit => commit.sha)).toEqual(history)
  })

  // ---- loadMoreFileHistory --------------------------------------------------

  it('loadMoreFileHistory lists all commits of the file, each once', async () => {
    const history = shas(1, 45)
    const serve = (list: string[]) => (_o: string, _n: string, _path: string, opts: { perPage: number; page?: number }) =>
      serveHistory({ HEAD: list })(_o, _n, { perPage: opts.perPage, page: opts.page })
    mockFetchFileCommits.mockImplementation(serve(history))
    const { result } = renderHook(() => useGitHistory())

    await act(() => result.current.fetchFileHistory('owner', 'repo', 'src/a.ts', 'main'))
    expect(result.current.fileCommits).toHaveLength(30)
    expect(result.current.hasMoreFileCommits).toBe(true)

    // A push moves c30 to the second page.
    mockFetchFileCommits.mockImplementation(serve(['pushed', ...history]))
    await act(() => result.current.loadMoreFileHistory('owner', 'repo'))

    expect(result.current.fileCommits.map(commit => commit.sha)).toEqual(history)
    expect(result.current.hasMoreFileCommits).toBe(false)
    expect(mockFetchFileCommits).toHaveBeenLastCalledWith(
      'owner', 'repo', 'src/a.ts', expect.objectContaining({ sha: 'main', page: 2 }),
    )
  })

  it('fetchFileHistory drops the commits of the previous file when loading fails', async () => {
    mockFetchFileCommits.mockResolvedValueOnce([makeCommit('a')])
    const { result } = renderHook(() => useGitHistory())
    await act(() => result.current.fetchFileHistory('owner', 'repo', 'src/a.ts'))

    mockFetchFileCommits.mockRejectedValueOnce(new Error('boom'))
    await act(() => result.current.fetchFileHistory('owner', 'repo', 'src/b.ts'))

    expect(result.current.fileCommits).toEqual([])
    expect(result.current.error).toBe('boom')
  })

  // ---- clearError ---------------------------------------------------------

  it('clearError resets error to null', async () => {
    mockFetchCommits.mockRejectedValue(new Error('boom'))

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })
    expect(result.current.error).toBe('boom')

    act(() => {
      result.current.clearError()
    })

    expect(result.current.error).toBeNull()
  })

  // ---- hasMore / pagination -----------------------------------------------

  it('sets hasMore=true when exactly PER_PAGE results are returned', async () => {
    const data = Array.from({ length: 30 }, (_, i) => makeCommit(`c${i}`))
    mockFetchCommits.mockResolvedValue(data)

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })

    expect(result.current.hasMore).toBe(true)
  })

  it('sets hasMore=false when fewer than PER_PAGE results are returned', async () => {
    mockFetchCommits.mockResolvedValue([makeCommit('a')])

    const { result } = renderHook(() => useGitHistory())

    await act(async () => {
      await result.current.fetchCommits('owner', 'repo')
    })

    expect(result.current.hasMore).toBe(false)
  })
})
