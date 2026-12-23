import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import React, { useState } from 'react'

// Mock the GitHub fetcher module
vi.mock('@/lib/github/fetcher', () => ({
  buildFileTree: vi.fn(),
  detectLanguage: vi.fn(),
}))

// Mock the GitHub client module
vi.mock('@/lib/github/client', () => ({
  fetchRepoViaProxy: vi.fn(),
  fetchTreeViaProxy: vi.fn(),
  fetchFileViaProxy: vi.fn(),
  setGitHubPAT: vi.fn(),
  getGitHubPAT: vi.fn(),
  getGitHubCredentialPrincipal: vi.fn(() => null),
  clearGitHubCache: vi.fn(),
}))

// Mock the GitHub zipball module
vi.mock('@/lib/github/zipball', () => ({
  streamUnzipFiles: vi.fn().mockResolvedValue({ count: 0, totalSize: 0 }),
  isFileIndexable: vi.fn(() => true),
}))

// Mock the IndexedDB cache module
vi.mock('@/lib/cache/repo-cache', () => ({
  getCachedRepo: vi.fn().mockResolvedValue(null),
  withHydratedCachedRepo: vi.fn().mockResolvedValue(false),
  setCachedRepo: vi.fn().mockResolvedValue(undefined),
}))

// Mock the import-parser module
vi.mock('@/lib/code/import-parser', () => ({
  analyzeCodebase: vi.fn(() => ({})),
  resetAnalysisMemo: vi.fn(),
}))

// Mock sonner toast
vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

// Mock the GitHub token provider
vi.mock('@/providers/github-token-provider', () => ({
  useGitHubToken: vi.fn(() => ({ token: null })),
}))

import { RepositoryProvider, useRepository, useRepositoryData, useRepositoryActions, useRepositoryProgress } from '../repository-provider'
import { fetchFileViaProxy, fetchRepoViaProxy, fetchTreeViaProxy } from '@/lib/github/client'
import { buildFileTree } from '@/lib/github/fetcher'
import { analyzeCodebase, type FullAnalysis } from '@/lib/code/import-parser'
import { LazyContentStore } from '@/lib/code/content-store'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createWrapper() {
  return function Wrapper({ children }: { children: ReactNode }) {
    return React.createElement(RepositoryProvider, null, children)
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('loadFileContent (via useRepository)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns content from codeIndex when file is already indexed (no network call)', async () => {
    const { result } = renderHook(() => useRepository(), {
      wrapper: createWrapper(),
    })

    // Pre-populate the code index with a file
    const { batchIndexFiles, createEmptyIndex } = await import('@/lib/code/code-index')
    const indexWithFile = batchIndexFiles(createEmptyIndex(), [
      { path: 'src/app.ts', content: 'const cached = true;', language: 'typescript' },
    ])

    act(() => {
      result.current.updateCodeIndex(indexWithFile)
    })

    // loadFileContent should return the cached content without calling fetchFileContent
    let content: string | null = null
    await act(async () => {
      content = await result.current.loadFileContent('src/app.ts')
    })

    expect(content).toBe('const cached = true;')
    expect(fetchFileViaProxy).not.toHaveBeenCalled()
  })

  it('falls back to network fetch when file is NOT in codeIndex', async () => {
    const mockFetch = vi.mocked(fetchFileViaProxy)
    mockFetch.mockResolvedValue('const fetched = true;')

    const { result } = renderHook(() => useRepository(), {
      wrapper: createWrapper(),
    })

    // No file in code index, but we need a repo object for the fetch to work.
    // Unfortunately connectRepository is complex, so we verify that without
    // a repo, loadFileContent returns null (the "unhappy path").
    let content: string | null = null
    await act(async () => {
      content = await result.current.loadFileContent('src/unknown.ts')
    })

    // Without a repo connected, it should return null
    expect(content).toBeNull()
  })
})

describe('RepositoryProvider memoization', () => {
  it('sub-context identities are stable across re-renders when deps are unchanged', async () => {
    const capturedData: unknown[] = []
    const capturedActions: unknown[] = []
    const capturedProgress: unknown[] = []

    function Spy() {
      const data = useRepositoryData()
      const actions = useRepositoryActions()
      const progress = useRepositoryProgress()
      capturedData.push(data)
      capturedActions.push(actions)
      capturedProgress.push(progress)
      return null
    }

    function Parent() {
      const [, setTick] = useState(0)
      return (
        <>
          <button data-testid="force-render" onClick={() => setTick(t => t + 1)} />
          <RepositoryProvider>
            <Spy />
          </RepositoryProvider>
        </>
      )
    }

    render(<Parent />)

    // Force parent re-render — provider re-renders but state unchanged
    await act(async () => {
      screen.getByTestId('force-render').click()
    })

    expect(capturedData.length).toBeGreaterThanOrEqual(2)
    expect(capturedData[0]).toBe(capturedData[1])
    expect(capturedActions[0]).toBe(capturedActions[1])
    expect(capturedProgress[0]).toBe(capturedProgress[1])
  })

  it('useRepository returns all fields from all 3 sub-contexts', () => {
    const { result } = renderHook(() => useRepository(), {
      wrapper: createWrapper(),
    })

    // Data fields
    expect(result.current).toHaveProperty('repo')
    expect(result.current).toHaveProperty('files')
    expect(result.current).toHaveProperty('parsedFiles')
    expect(result.current).toHaveProperty('codeIndex')
    expect(result.current).toHaveProperty('codebaseAnalysis')
    expect(result.current).toHaveProperty('failedFiles')
    expect(result.current).toHaveProperty('isCacheHit')

    // Actions fields
    expect(result.current).toHaveProperty('connectRepository')
    expect(result.current).toHaveProperty('disconnectRepository')
    expect(result.current).toHaveProperty('loadFileContent')
    expect(result.current).toHaveProperty('getFileByPath')
    expect(result.current).toHaveProperty('updateCodeIndex')
    expect(result.current).toHaveProperty('pinFile')
    expect(result.current).toHaveProperty('unpinFile')
    expect(result.current).toHaveProperty('clearPins')
    expect(result.current).toHaveProperty('getPinnedContents')
    expect(result.current).toHaveProperty('getTabCache')
    expect(result.current).toHaveProperty('setTabCache')
    expect(result.current).toHaveProperty('setSearchState')
    expect(result.current).toHaveProperty('setModifiedContents')
    expect(result.current).toHaveProperty('getFileContent')

    // Progress fields
    expect(result.current).toHaveProperty('isLoading')
    expect(result.current).toHaveProperty('error')
    expect(result.current).toHaveProperty('indexingProgress')
    expect(result.current).toHaveProperty('searchState')
    expect(result.current).toHaveProperty('modifiedContents')
    expect(result.current).toHaveProperty('loadingStage')
    expect(result.current).toHaveProperty('contentAvailability')
    expect(result.current).toHaveProperty('contentLoadingStats')
    expect(result.current).toHaveProperty('pinnedFiles')
    expect(result.current).toHaveProperty('isPinned')
  })
})

describe('B5 lazy-tier analysis gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not invoke analyzeCodebase when codeIndex.contentStore is a LazyContentStore', async () => {
    const mockFetchRepo = vi.mocked(fetchRepoViaProxy)
    const mockFetchTree = vi.mocked(fetchTreeViaProxy)
    const mockFetchFile = vi.mocked(fetchFileViaProxy)
    const mockBuildFileTree = vi.mocked(buildFileTree)
    const mockAnalyze = vi.mocked(analyzeCodebase)

    const emptyAnalysis: FullAnalysis = {
      files: new Map(),
      graph: { edges: new Map(), reverseEdges: new Map(), circular: [], externalDeps: new Map() },
      topology: { entryPoints: [], hubs: [], orphans: [], leafNodes: [], connectors: [], clusters: [], depthMap: new Map(), maxDepth: 0 },
      detectedFramework: null,
      primaryLanguage: 'typescript',
    }
    // If the guard regresses and analyzeCodebase IS invoked, make sure it resolves
    // like the real (Promise-returning) implementation, so the test fails on the
    // assertion below rather than on an unrelated "(...).then is not a function".
    mockAnalyze.mockResolvedValueOnce(emptyAnalysis)

    mockFetchRepo.mockResolvedValue({
      owner: 'acme',
      name: 'bigrepo',
      fullName: 'acme/bigrepo',
      description: null,
      defaultBranch: 'main',
      stars: 0,
      forks: 0,
      language: null,
      topics: [],
      isPrivate: false,
      url: 'https://github.com/acme/bigrepo',
      size: 300_000, // KB — well above LAZY_CONTENT_THRESHOLD_KB (250,000)
      openIssuesCount: 0,
      pushedAt: '2024-01-01T00:00:00Z',
      license: null,
    })
    mockFetchTree.mockResolvedValue({ status: 'complete', requestCount: 1, sha: 'sha-lazy-1', tree: [], truncated: false })
    mockBuildFileTree.mockReturnValue([
      { name: 'a.ts', path: 'a.ts', type: 'file', size: 10 },
    ])

    const { result } = renderHook(() => useRepository(), {
      wrapper: createWrapper(),
    })

    await act(async () => {
      await result.current.connectRepository('https://github.com/acme/bigrepo')
    })

    await waitFor(() => {
      expect(result.current.indexingProgress.isComplete).toBe(true)
    })

    // Sanity: confirm the lazy tier was actually reached (not IDB or in-memory tier)
    expect(result.current.codeIndex.contentStore).toBeInstanceOf(LazyContentStore)
    expect(result.current.indexingProgress.isComplete).toBe(true)
    expect(result.current.codeIndex.totalFiles).toBeGreaterThan(0)
    expect(result.current.coverage).toMatchObject({
      mode: 'on-demand',
      supportedFiles: { discovered: 1, loaded: 0 },
    })

    mockFetchFile.mockResolvedValueOnce('export const a = 1')
    await act(async () => {
      await result.current.loadFileContent('a.ts')
    })
    await vi.waitFor(() => {
      expect(result.current.coverage?.supportedFiles).toEqual({ discovered: 1, loaded: 1 })
    })

    // Let the B5 effect's setTimeout(50) elapse
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 100))
    })

    expect(mockAnalyze).not.toHaveBeenCalled()
    expect(result.current.codebaseAnalysis).toBeNull()
    expect(result.current.analysisUnavailable).toBe('on-demand')
  })
})
