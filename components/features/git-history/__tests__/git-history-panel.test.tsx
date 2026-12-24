import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('@/providers', () => ({
  useApp: vi.fn(() => ({ selectedFilePath: null, setSelectedFilePath: vi.fn() })),
  useRepository: vi.fn(() => ({
    repo: { owner: 'test', name: 'repo', defaultBranch: 'main' },
    getTabCache: vi.fn(() => undefined),
    setTabCache: vi.fn(),
  })),
  useRepositoryData: vi.fn(() => ({
    repo: { owner: 'test', name: 'repo', defaultBranch: 'main' },
    repositorySession: { id: 1, signal: new AbortController().signal },
  })),
  useRepositoryActions: vi.fn(() => ({
    getTabCache: vi.fn(() => undefined),
    setTabCache: vi.fn(),
    isRepositorySessionCurrent: vi.fn(() => true),
  })),
}))

vi.mock('next-auth/react', () => ({
  useSession: vi.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

vi.mock('@/lib/github/client', () => ({
  fetchBlameViaProxy: vi.fn(),
  fetchCommitsViaProxy: vi.fn().mockResolvedValue([]),
  fetchFileCommitsViaProxy: vi.fn(),
  fetchCommitDetailViaProxy: vi.fn(),
  fetchFileViaProxy: vi.fn(),
}))

// Loading the real chart library takes seconds.
vi.mock('@/lib/lazy-recharts', () => ({
  loadRecharts: vi.fn(() => Promise.resolve(null)),
}))

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  TooltipProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

import { useApp, useRepository, useRepositoryData, useRepositoryActions } from '@/providers'
import {
  fetchBlameViaProxy,
  fetchCommitDetailViaProxy,
  fetchCommitsViaProxy,
  fetchFileCommitsViaProxy,
  fetchFileViaProxy,
} from '@/lib/github/client'
import { GitHistoryPanel } from '../git-history-panel'

function makeCommit(sha: string, message: string) {
  return {
    sha,
    message,
    authorName: 'Alice',
    authorEmail: 'alice@example.com',
    authorDate: '2024-06-15T10:00:00Z',
    committerName: 'Alice',
    committerDate: '2024-06-15T10:00:00Z',
    url: `https://github.com/test/repo/commit/${sha}`,
    authorLogin: 'alice',
    authorAvatarUrl: null,
    parents: [{ sha: 'parent' }],
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('GitHistoryPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset mocks to default values for each test
    vi.mocked(useApp).mockReturnValue({
      selectedFilePath: null,
      setSelectedFilePath: vi.fn(),
    } as unknown as ReturnType<typeof useApp>)
    vi.mocked(useRepository).mockReturnValue({
      repo: { owner: 'test', name: 'repo', defaultBranch: 'main' },
      getTabCache: vi.fn(() => undefined),
      setTabCache: vi.fn(),
    } as unknown as ReturnType<typeof useRepository>)
    vi.mocked(useRepositoryData).mockReturnValue({
      repo: { owner: 'test', name: 'repo', defaultBranch: 'main' },
    } as unknown as ReturnType<typeof useRepositoryData>)
    vi.mocked(useRepositoryActions).mockReturnValue({
      getTabCache: vi.fn(() => undefined),
      setTabCache: vi.fn(),
      isRepositorySessionCurrent: vi.fn(() => true),
    } as unknown as ReturnType<typeof useRepositoryActions>)
    vi.mocked(fetchCommitsViaProxy).mockResolvedValue([])
  })

  it('shows view mode tabs including Timeline', () => {
    render(<GitHistoryPanel />)

    expect(screen.getByRole('button', { name: /timeline/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /blame/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /file history/i })).toBeInTheDocument()
  })

  it('shows "no repo" message when repo is null', () => {
    vi.mocked(useRepository).mockReturnValue({ repo: null, getTabCache: vi.fn(() => undefined), setTabCache: vi.fn() } as unknown as ReturnType<typeof useRepository>)
    vi.mocked(useRepositoryData).mockReturnValue({ repo: null } as unknown as ReturnType<typeof useRepositoryData>)

    render(<GitHistoryPanel />)

    expect(screen.getByText(/connect a repository/i)).toBeInTheDocument()
  })

  it('disables file-specific tabs when no file is selected', () => {
    render(<GitHistoryPanel />)

    const blameBtn = screen.getByRole('button', { name: /blame/i })
    const fileHistoryBtn = screen.getByRole('button', { name: /file history/i })

    expect(blameBtn).toBeDisabled()
    expect(fileHistoryBtn).toBeDisabled()
  })

  it('enables file-specific tabs when a file is selected', () => {
    vi.mocked(useApp).mockReturnValue({
      selectedFilePath: 'src/index.ts',
      setSelectedFilePath: vi.fn(),
    } as unknown as ReturnType<typeof useApp>)

    render(<GitHistoryPanel />)

    const blameBtn = screen.getByRole('button', { name: /blame/i })
    const fileHistoryBtn = screen.getByRole('button', { name: /file history/i })

    expect(blameBtn).not.toBeDisabled()
    expect(fileHistoryBtn).not.toBeDisabled()
  })

  it('shows cursor-not-allowed on disabled tabs', () => {
    render(<GitHistoryPanel />)

    const blameBtn = screen.getByRole('button', { name: /blame/i })
    expect(blameBtn.className).toContain('cursor-not-allowed')
  })

  it('shows hint to select a file when on timeline with no file', () => {
    render(<GitHistoryPanel />)

    expect(
      screen.getByText(/select a file in code tab to unlock file history and blame/i),
    ).toBeInTheDocument()
  })

  it('hides hint when a file is selected', () => {
    vi.mocked(useApp).mockReturnValue({
      selectedFilePath: 'src/index.ts',
      setSelectedFilePath: vi.fn(),
    } as unknown as ReturnType<typeof useApp>)

    render(<GitHistoryPanel />)

    expect(
      screen.queryByText(/select a file in code tab to unlock file history and blame/i),
    ).not.toBeInTheDocument()
  })

  it('shows tooltip text for disabled tabs', () => {
    render(<GitHistoryPanel />)

    // Tooltip content is rendered (mocked as simple span)
    const tooltipTexts = screen.getAllByText(/select a file in the code tab first/i)
    expect(tooltipTexts.length).toBeGreaterThan(0)
  })

  it('loads the new repository timeline after switching from a populated repository', async () => {
    const firstSession = { id: 1, signal: new AbortController().signal }
    const secondSession = { id: 2, signal: new AbortController().signal }
    let repositoryData = {
      repo: { owner: 'first-owner', name: 'first-repo', defaultBranch: 'main' },
      repositorySession: firstSession,
    }
    vi.mocked(useRepositoryData).mockImplementation(
      () => repositoryData as ReturnType<typeof useRepositoryData>,
    )
    vi.mocked(useRepositoryActions).mockReturnValue({
      getTabCache: vi.fn(() => undefined),
      setTabCache: vi.fn(),
      isRepositorySessionCurrent: vi.fn(
        candidate => candidate === repositoryData.repositorySession,
      ),
    } as unknown as ReturnType<typeof useRepositoryActions>)
    vi.mocked(fetchCommitsViaProxy)
      .mockResolvedValueOnce([makeCommit('first-sha', 'First repository commit')])
      .mockResolvedValueOnce([makeCommit('second-sha', 'Second repository commit')])

    const { rerender } = render(<GitHistoryPanel />)
    expect(await screen.findByText('First repository commit')).toBeInTheDocument()

    repositoryData = {
      repo: { owner: 'second-owner', name: 'second-repo', defaultBranch: 'main' },
      repositorySession: secondSession,
    }
    rerender(<GitHistoryPanel />)

    expect(await screen.findByText('Second repository commit')).toBeInTheDocument()
    expect(screen.queryByText('First repository commit')).not.toBeInTheDocument()
    expect(fetchCommitsViaProxy).toHaveBeenLastCalledWith(
      'second-owner',
      'second-repo',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('loads the new repository timeline when the previous request is still pending', async () => {
    const firstSession = { id: 1, signal: new AbortController().signal }
    const secondSession = { id: 2, signal: new AbortController().signal }
    let repositoryData = {
      repo: { owner: 'first-owner', name: 'first-repo', defaultBranch: 'main' },
      repositorySession: firstSession,
    }
    let resolveFirstRequest!: (commits: ReturnType<typeof makeCommit>[]) => void
    const firstRequest = new Promise<ReturnType<typeof makeCommit>[]>(resolve => {
      resolveFirstRequest = resolve
    })
    vi.mocked(useRepositoryData).mockImplementation(
      () => repositoryData as ReturnType<typeof useRepositoryData>,
    )
    vi.mocked(useRepositoryActions).mockReturnValue({
      getTabCache: vi.fn(() => undefined),
      setTabCache: vi.fn(),
      isRepositorySessionCurrent: vi.fn(
        candidate => candidate === repositoryData.repositorySession,
      ),
    } as unknown as ReturnType<typeof useRepositoryActions>)
    vi.mocked(fetchCommitsViaProxy)
      .mockReturnValueOnce(firstRequest)
      .mockResolvedValueOnce([makeCommit('second-sha', 'Second repository commit')])

    const { rerender } = render(<GitHistoryPanel />)
    await waitFor(() => expect(fetchCommitsViaProxy).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /insights/i }))
    expect(fetchCommitsViaProxy).toHaveBeenCalledTimes(1)

    repositoryData = {
      repo: { owner: 'second-owner', name: 'second-repo', defaultBranch: 'main' },
      repositorySession: secondSession,
    }
    rerender(<GitHistoryPanel />)

    expect(await screen.findByText('Second repository commit')).toBeInTheDocument()
    expect(fetchCommitsViaProxy).toHaveBeenLastCalledWith(
      'second-owner',
      'second-repo',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )

    await act(async () => {
      resolveFirstRequest([makeCommit('first-sha', 'First repository commit')])
      await firstRequest
    })
    expect(screen.queryByText('First repository commit')).not.toBeInTheDocument()
  })

  const page = (path: string, from: number, count: number) =>
    Array.from({ length: count }, (_, i) => makeCommit(`${path}-${from + i}`, `${path} commit ${from + i}`))

  function openRepository() {
    const data = {
      repo: { owner: 'test', name: 'repo', defaultBranch: 'main' },
      repositorySession: { id: 1, signal: new AbortController().signal },
    }
    vi.mocked(useRepositoryData).mockReturnValue(data as ReturnType<typeof useRepositoryData>)
  }

  function selectFile(path: string) {
    vi.mocked(useApp).mockReturnValue({
      selectedFilePath: path,
      setSelectedFilePath: vi.fn(),
    } as unknown as ReturnType<typeof useApp>)
  }

  it('loads the rest of a file history and keeps it after viewing a commit', async () => {
    openRepository()
    selectFile('a.ts')
    vi.mocked(fetchCommitsViaProxy).mockResolvedValue([makeCommit('tip', 'Newest commit')])
    vi.mocked(fetchFileCommitsViaProxy).mockImplementation(async (_owner, _name, path, opts) =>
      opts?.page === 2 ? page(path, 31, 5) : page(path, 1, 30))
    vi.mocked(fetchCommitDetailViaProxy).mockResolvedValue({
      ...makeCommit('a.ts-35', 'a.ts commit 35'),
      stats: { additions: 0, deletions: 0, total: 0 },
      files: [],
    } as unknown as Awaited<ReturnType<typeof fetchCommitDetailViaProxy>>)
    render(<GitHistoryPanel />)
    await screen.findByText('Newest commit')

    fireEvent.click(screen.getByRole('button', { name: /file history/i }))
    expect(await screen.findByText('30+ commits')).toBeInTheDocument()
    // The commit the timeline starts at, so that both lists show the same state of the repository.
    expect(fetchFileCommitsViaProxy).toHaveBeenLastCalledWith(
      'test', 'repo', 'a.ts', expect.objectContaining({ sha: 'tip' }),
    )

    // By text: a search by role computes the name of every commit row, which is slow.
    fireEvent.click(screen.getByText('Load more'))
    fireEvent.click(await screen.findByText('a.ts commit 35'))
    fireEvent.click(await screen.findByText('Back'))

    expect(await screen.findByText('35 commits')).toBeInTheDocument()
  })

  it('shows the history of the newly selected file', async () => {
    openRepository()
    selectFile('a.ts')
    vi.mocked(fetchFileCommitsViaProxy).mockImplementation(async (_owner, _name, path) => page(path, 1, 1))
    const { rerender } = render(<GitHistoryPanel />)
    fireEvent.click(screen.getByRole('button', { name: /file history/i }))
    await screen.findByText('a.ts commit 1')

    selectFile('b.ts')
    rerender(<GitHistoryPanel />)

    expect(await screen.findByText('b.ts commit 1')).toBeInTheDocument()
    expect(screen.queryByText('a.ts commit 1')).not.toBeInTheDocument()
  })

  it('says how many commits the insights cover and loads more of them', async () => {
    openRepository()
    vi.mocked(fetchCommitsViaProxy).mockImplementation(async (_owner, _name, opts) =>
      opts?.page === 2 ? page('repo', 31, 5) : page('repo', 1, 30))
    render(<GitHistoryPanel />)
    await screen.findByText('repo commit 1')

    fireEvent.click(screen.getByRole('button', { name: /insights/i }))
    expect(screen.getByText('Based on the 30 most recent commits')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))

    await waitFor(() => expect(screen.queryByText(/most recent commits/)).not.toBeInTheDocument())
  })

  it('leaves the error of another view behind when returning to a loaded file history', async () => {
    openRepository()
    selectFile('a.ts')
    vi.mocked(fetchFileCommitsViaProxy).mockResolvedValue(page('a.ts', 1, 1))
    vi.mocked(fetchBlameViaProxy).mockRejectedValue(new Error('Blame failed'))
    vi.mocked(fetchFileViaProxy).mockResolvedValue('')
    render(<GitHistoryPanel />)
    fireEvent.click(screen.getByRole('button', { name: /file history/i }))
    await screen.findByText('a.ts commit 1')
    fireEvent.click(screen.getByRole('button', { name: /blame/i }))
    await screen.findByText('Blame failed')

    fireEvent.click(screen.getByRole('button', { name: /file history/i }))

    expect(await screen.findByText('a.ts commit 1')).toBeInTheDocument()
    expect(screen.queryByText('Blame failed')).not.toBeInTheDocument()
  })

  it('stays on a loaded file history when a commit opened before it arrives', async () => {
    openRepository()
    selectFile('a.ts')
    vi.mocked(fetchCommitsViaProxy).mockResolvedValue([makeCommit('tip', 'Newest commit')])
    vi.mocked(fetchFileCommitsViaProxy).mockResolvedValue(page('a.ts', 1, 1))
    let resolveDetail!: (detail: Awaited<ReturnType<typeof fetchCommitDetailViaProxy>>) => void
    vi.mocked(fetchCommitDetailViaProxy).mockReturnValue(new Promise(resolve => { resolveDetail = resolve }))
    render(<GitHistoryPanel />)
    await screen.findByText('Newest commit')
    fireEvent.click(screen.getByRole('button', { name: /file history/i }))
    await screen.findByText('a.ts commit 1')
    fireEvent.click(screen.getByRole('button', { name: /timeline/i }))
    fireEvent.click(await screen.findByText('Newest commit'))

    fireEvent.click(screen.getByRole('button', { name: /file history/i }))
    await act(async () => resolveDetail({
      ...makeCommit('tip', 'Newest commit'),
      stats: { additions: 0, deletions: 0, total: 0 },
      files: [],
    } as unknown as Awaited<ReturnType<typeof fetchCommitDetailViaProxy>>))

    expect(screen.getByText('a.ts commit 1')).toBeInTheDocument()
    expect(screen.getByText('All commits loaded')).toBeInTheDocument()
  })

  it('offers more commits when the loaded ones are all merges', async () => {
    openRepository()
    const merges = page('repo', 1, 30).map(commit => ({ ...commit, parents: [{ sha: 'p1' }, { sha: 'p2' }] }))
    vi.mocked(fetchCommitsViaProxy).mockResolvedValue(merges)
    render(<GitHistoryPanel />)
    await screen.findByText('repo commit 1')

    fireEvent.click(screen.getByRole('button', { name: /insights/i }))

    expect(screen.getByText(/not enough commit data/i)).toBeInTheDocument()
    expect(screen.getByText('Based on the 30 most recent commits')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled()
  })
})
