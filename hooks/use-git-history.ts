"use client"

import { useState, useMemo, useCallback, useRef, useEffect } from "react"
import type { BlameData, CommitDetail } from "@/types/git-history"
import type { GitHubCommit } from "@/types/repository"
import type { RepositorySession } from '@/providers/repository-provider'
import {
  fetchBlameViaProxy,
  fetchCommitsViaProxy,
  fetchFileCommitsViaProxy,
  fetchCommitDetailViaProxy,
} from "@/lib/github/client"
import { isGitHubError } from "@/lib/github/errors"
import {
  groupCommitsByDate,
  computeBlameStats,
  type CommitGroup,
  type BlameAuthorStats,
} from "@/lib/git-history"

export type GitHistoryView = 'timeline' | 'blame' | 'file-history' | 'commit-detail' | 'insights'

const PER_PAGE = 30
const NO_COMMITS: GitHubCommit[] = []

interface FileHistory {
  path: string
  ref?: string
  commits: GitHubCommit[]
  page: number
  hasMore: boolean
}

interface UseGitHistoryReturn {
  /** Current view mode */
  viewMode: GitHistoryView
  /** Blame data for current file */
  blameData: BlameData | null
  /** Repo-wide commit list */
  commits: GitHubCommit[]
  commitsSession: RepositorySession | null
  /** Commits for a specific file */
  fileCommits: GitHubCommit[]
  /** File that `fileCommits` belongs to, or null while none is loaded */
  fileHistoryPath: string | null
  /** Whether the file has more commits to load */
  hasMoreFileCommits: boolean
  /** Expanded commit detail */
  selectedCommit: CommitDetail | null
  /** Loading state */
  isLoading: boolean
  /** Error message */
  error: string | null
  /** Whether more commits can be loaded */
  hasMore: boolean
  /** Current pagination page */
  currentPage: number
  /** Commits grouped by date */
  commitsByDate: CommitGroup[]
  /** Per-author blame stats */
  blameStats: BlameAuthorStats[]

  /** Fetch blame data for a file */
  fetchBlame: (owner: string, name: string, ref: string, path: string) => Promise<void>
  /** Fetch the newest repo-wide commits of `ref`, or of the default branch */
  fetchCommits: (owner: string, name: string, opts?: { ref?: string }) => Promise<void>
  /** Fetch the newest commits of a file from `ref` (branch, tag or commit), or from the default branch */
  fetchFileHistory: (owner: string, name: string, path: string, ref?: string) => Promise<void>
  /** Fetch detailed commit information */
  fetchCommitDetail: (owner: string, name: string, sha: string) => Promise<void>
  /** Load next page of commits */
  loadMoreCommits: (owner: string, name: string) => Promise<void>
  /** Load next page of commits for the file of `fileHistoryPath` */
  loadMoreFileHistory: (owner: string, name: string) => Promise<void>
  /** Switch view mode */
  setViewMode: (mode: GitHistoryView) => void
  /** Cancel the request in progress and clear the error */
  cancelRequest: () => void
  /** Clear error state */
  clearError: () => void
  /** Reset all state */
  reset: () => void
  /** Hydrate commits from cached data */
  hydrateCommits: (data: { commits: GitHubCommit[]; hasMore: boolean }) => void
}

export function useGitHistory(
  repositorySession: RepositorySession | null = null,
  isRepositorySessionCurrent: (session: RepositorySession | null) => boolean = () => true,
): UseGitHistoryReturn {
  const [viewMode, setViewMode] = useState<GitHistoryView>('timeline')
  const [blameData, setBlameData] = useState<BlameData | null>(null)
  const [commits, setCommits] = useState<GitHubCommit[]>([])
  const [commitsSession, setCommitsSession] = useState<RepositorySession | null>(null)
  const [fileHistory, setFileHistory] = useState<FileHistory | null>(null)
  const [selectedCommit, setSelectedCommit] = useState<CommitDetail | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const operationRef = useRef<{ generation: number; controller: AbortController } | null>(null)
  const generationRef = useRef(0)

  const beginOperation = useCallback(() => {
    operationRef.current?.controller.abort()
    const operation = { generation: ++generationRef.current, controller: new AbortController() }
    operationRef.current = operation
    return operation
  }, [])

  const isOperationCurrent = useCallback((
    operation: { generation: number; controller: AbortController },
    session: RepositorySession | null,
  ) => operationRef.current === operation
    && !operation.controller.signal.aborted
    && isRepositorySessionCurrent(session), [isRepositorySessionCurrent])

  useEffect(() => () => {
    operationRef.current?.controller.abort()
    operationRef.current = null
    generationRef.current += 1
  }, [repositorySession])

  const commitsByDate = useMemo(
    () => groupCommitsByDate(commits),
    [commits],
  )

  const blameStats = useMemo(
    () => (blameData ? computeBlameStats(blameData.ranges) : []),
    [blameData],
  )

  const fetchBlame = useCallback(async (
    owner: string,
    name: string,
    ref: string,
    path: string,
  ) => {
    const requestSession = repositorySession
    if (!isRepositorySessionCurrent(requestSession)) return
    const operation = beginOperation()
    setIsLoading(true)
    setError(null)
    try {
      const data = await fetchBlameViaProxy(owner, name, ref, path, {
        signal: operation.controller.signal,
      })
      if (!isOperationCurrent(operation, requestSession)) return
      setBlameData(data)
    } catch (err) {
      if (!isOperationCurrent(operation, requestSession)) return
      if (isGitHubError(err) && err.kind === 'unauthorized') {
        setError('Login required to view blame data. Blame uses the GitHub GraphQL API which requires authentication.')
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load blame data')
      }
    } finally {
      if (isOperationCurrent(operation, requestSession)) setIsLoading(false)
    }
  }, [beginOperation, isOperationCurrent, repositorySession, isRepositorySessionCurrent])

  const fetchCommits = useCallback(async (
    owner: string,
    name: string,
    opts?: { ref?: string },
  ) => {
    const requestSession = repositorySession
    if (!isRepositorySessionCurrent(requestSession)) return
    const operation = beginOperation()
    setIsLoading(true)
    setError(null)
    try {
      const data = await fetchCommitsViaProxy(owner, name, {
        sha: opts?.ref,
        perPage: PER_PAGE,
        signal: operation.controller.signal,
      })
      if (!isOperationCurrent(operation, requestSession)) return
      setCommits(data)
      setHasMore(data.length >= PER_PAGE)
      setCommitsSession(requestSession)
      setCurrentPage(1)
    } catch (err) {
      if (!isOperationCurrent(operation, requestSession)) return
      setError(err instanceof Error ? err.message : 'Failed to load commits')
    } finally {
      if (isOperationCurrent(operation, requestSession)) setIsLoading(false)
    }
  }, [beginOperation, isOperationCurrent, repositorySession, isRepositorySessionCurrent])

  const fetchFileHistory = useCallback(async (
    owner: string,
    name: string,
    path: string,
    ref?: string,
  ) => {
    const requestSession = repositorySession
    if (!isRepositorySessionCurrent(requestSession)) return
    const operation = beginOperation()
    setFileHistory(null)
    setIsLoading(true)
    setError(null)
    try {
      const data = await fetchFileCommitsViaProxy(owner, name, path, {
        sha: ref,
        perPage: PER_PAGE,
        signal: operation.controller.signal,
      })
      if (!isOperationCurrent(operation, requestSession)) return
      setFileHistory({ path, ref, commits: data, page: 1, hasMore: data.length >= PER_PAGE })
    } catch (err) {
      if (!isOperationCurrent(operation, requestSession)) return
      setError(err instanceof Error ? err.message : 'Failed to load file history')
    } finally {
      if (isOperationCurrent(operation, requestSession)) setIsLoading(false)
    }
  }, [beginOperation, isOperationCurrent, repositorySession, isRepositorySessionCurrent])

  const fetchCommitDetail = useCallback(async (
    owner: string,
    name: string,
    sha: string,
  ) => {
    const requestSession = repositorySession
    if (!isRepositorySessionCurrent(requestSession)) return
    const operation = beginOperation()
    setIsLoading(true)
    setError(null)
    try {
      const data = await fetchCommitDetailViaProxy(owner, name, sha, {
        signal: operation.controller.signal,
      })
      if (!isOperationCurrent(operation, requestSession)) return
      setSelectedCommit(data)
      setViewMode('commit-detail')
    } catch (err) {
      if (!isOperationCurrent(operation, requestSession)) return
      setError(err instanceof Error ? err.message : 'Failed to load commit details')
    } finally {
      if (isOperationCurrent(operation, requestSession)) setIsLoading(false)
    }
  }, [beginOperation, isOperationCurrent, repositorySession, isRepositorySessionCurrent])

  const loadMoreCommits = useCallback(async (
    owner: string,
    name: string,
  ) => {
    const requestSession = repositorySession
    if (!isRepositorySessionCurrent(requestSession)) return
    if (commits.length === 0 || !hasMore) return
    const operation = beginOperation()
    const page = currentPage + 1
    setIsLoading(true)
    setError(null)
    try {
      const data = await fetchCommitsViaProxy(owner, name, {
        // Pages of the newest commit stay the same when someone pushes. The history of the last
        // listed commit would leave out the commits on parallel branches.
        sha: commits[0].sha,
        perPage: PER_PAGE,
        page,
        signal: operation.controller.signal,
      })
      if (!isOperationCurrent(operation, requestSession)) return
      setCommits(prev => [...prev, ...data])
      setHasMore(data.length >= PER_PAGE)
      setCurrentPage(page)
    } catch (err) {
      if (!isOperationCurrent(operation, requestSession)) return
      setError(err instanceof Error ? err.message : 'Failed to load commits')
    } finally {
      if (isOperationCurrent(operation, requestSession)) setIsLoading(false)
    }
  }, [beginOperation, commits, currentPage, hasMore, isOperationCurrent, repositorySession, isRepositorySessionCurrent])

  const loadMoreFileHistory = useCallback(async (
    owner: string,
    name: string,
  ) => {
    const requestSession = repositorySession
    if (!isRepositorySessionCurrent(requestSession)) return
    if (!fileHistory?.hasMore) return
    const operation = beginOperation()
    const page = fileHistory.page + 1
    setIsLoading(true)
    setError(null)
    try {
      const data = await fetchFileCommitsViaProxy(owner, name, fileHistory.path, {
        sha: fileHistory.ref,
        perPage: PER_PAGE,
        page,
        signal: operation.controller.signal,
      })
      if (!isOperationCurrent(operation, requestSession)) return
      // A push to a branch moves commits that are already listed to the next page.
      const listed = new Set(fileHistory.commits.map(commit => commit.sha))
      setFileHistory({
        ...fileHistory,
        commits: [...fileHistory.commits, ...data.filter(commit => !listed.has(commit.sha))],
        page,
        hasMore: data.length >= PER_PAGE,
      })
    } catch (err) {
      if (!isOperationCurrent(operation, requestSession)) return
      setError(err instanceof Error ? err.message : 'Failed to load file history')
    } finally {
      if (isOperationCurrent(operation, requestSession)) setIsLoading(false)
    }
  }, [beginOperation, fileHistory, isOperationCurrent, repositorySession, isRepositorySessionCurrent])

  const clearError = useCallback(() => {
    setError(null)
  }, [])

  const cancelRequest = useCallback(() => {
    operationRef.current?.controller.abort()
    operationRef.current = null
    generationRef.current += 1
    setIsLoading(false)
    setError(null)
  }, [])

  const reset = useCallback(() => {
    cancelRequest()
    setViewMode('timeline')
    setBlameData(null)
    setCommits([])
    setCommitsSession(null)
    setFileHistory(null)
    setSelectedCommit(null)
    setHasMore(false)
    setCurrentPage(1)
  }, [cancelRequest])

  const hydrateCommits = useCallback((data: { commits: GitHubCommit[]; hasMore: boolean }) => {
    if (!isRepositorySessionCurrent(repositorySession)) return
    beginOperation()
    setCommits(data.commits)
    setHasMore(data.hasMore)
    setCommitsSession(repositorySession)
    setCurrentPage(Math.ceil(data.commits.length / PER_PAGE))
    setIsLoading(false)
  }, [beginOperation, repositorySession, isRepositorySessionCurrent])

  return {
    viewMode,
    blameData,
    commits,
    commitsSession,
    fileCommits: fileHistory?.commits ?? NO_COMMITS,
    fileHistoryPath: fileHistory?.path ?? null,
    hasMoreFileCommits: fileHistory?.hasMore ?? false,
    selectedCommit,
    isLoading,
    error,
    hasMore,
    currentPage,
    commitsByDate,
    blameStats,
    fetchBlame,
    fetchCommits,
    fetchFileHistory,
    fetchCommitDetail,
    loadMoreCommits,
    loadMoreFileHistory,
    setViewMode,
    cancelRequest,
    clearError,
    reset,
    hydrateCommits,
  }
}
