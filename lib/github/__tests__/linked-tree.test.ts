import { describe, expect, it, vi } from 'vitest'
import type { ResolvedRepoTree } from '@/types/repository'
import { gitHubErrorMessage } from '../errors'
import { fetchLinkedTree, getRepoRef, MAX_REF_SEGMENTS } from '../linked-tree'

function complete(ref: string): ResolvedRepoTree {
  return {
    status: 'complete', sha: `${ref}-sha`, truncated: false, requestCount: 1,
    tree: [{ path: 'a.ts', mode: '100644', type: 'blob', sha: 'a', size: 1 }],
  }
}

function failed(message: string): ResolvedRepoTree {
  return {
    status: 'partial', sha: 'x', truncated: true, requestCount: 1, tree: [], reasons: ['fetch-failed'],
    failureDetails: [{ path: '.', reason: 'fetch-failed', message }], failedSubtrees: ['.'],
  }
}

const missing = () => failed(gitHubErrorMessage('not_found', { resource: 'tree' }))

/** A repository that has only the given refs. */
function repoWith(...refs: string[]) {
  return vi.fn(async (ref: string) => refs.includes(ref) ? complete(ref) : missing())
}

describe('fetchLinkedTree', () => {
  it('loads the default branch for a plain repository link', async () => {
    const fetchTree = repoWith('main')
    const linked = await fetchLinkedTree({}, 'main', fetchTree)
    expect(linked).toEqual({ tree: complete('main'), path: undefined })
    expect(fetchTree.mock.calls).toEqual([['main']])
  })

  it.each([
    [['main', 'src', 'a.ts'], 'main'],
    [['HEAD', 'src', 'a.ts'], 'main'],
    [['release', 'v2', 'src', 'a.ts'], 'release/v2'],
  ])('recognizes the default branch in %j', async (refSegments, defaultBranch) => {
    const fetchTree = repoWith(defaultBranch)
    const linked = await fetchLinkedTree({ refSegments, isFile: true }, defaultBranch, fetchTree)
    expect(linked.ref).toBeUndefined()
    expect(linked.path).toBe('src/a.ts')
    expect(fetchTree).toHaveBeenCalledOnce()
  })

  it('does not mistake a branch that starts like the default branch', async () => {
    const linked = await fetchLinkedTree({ refSegments: ['main-2'] }, 'main', repoWith('main', 'main-2'))
    expect(linked.ref).toBe('main-2')
  })

  it('finds a branch name that contains slashes', async () => {
    const fetchTree = repoWith('main', 'feat/login')
    const linked = await fetchLinkedTree({ refSegments: ['feat', 'login', 'src', 'a.ts'], isFile: true }, 'main', fetchTree)
    expect(linked).toEqual({ tree: complete('feat/login'), ref: 'feat/login', path: 'src/a.ts' })
    expect(fetchTree.mock.calls).toEqual([['feat'], ['feat/login']])
  })

  it('falls back to the default branch when the ref does not exist', async () => {
    const fetchTree = repoWith('main')
    const linked = await fetchLinkedTree({ refSegments: ['gone', 'a.ts'], isFile: true }, 'main', fetchTree)
    expect(linked).toEqual({ tree: complete('main'), isRefMissing: true })
    expect(fetchTree.mock.calls).toEqual([['gone'], ['main']])
  })

  it('limits the requests a long link can cause', async () => {
    const fetchTree = repoWith('main')
    await fetchLinkedTree({ refSegments: 'a/b/c/d/e/f/g/h/i'.split('/') }, 'main', fetchTree)
    expect(fetchTree).toHaveBeenCalledTimes(MAX_REF_SEGMENTS + 1)
  })

  it('does not treat a rate limit as a missing ref', async () => {
    const limited = failed(gitHubErrorMessage('rate_limited', { resource: 'tree' }))
    const fetchTree = vi.fn(async () => limited)
    const linked = await fetchLinkedTree({ refSegments: ['dev', 'src'] }, 'main', fetchTree)
    expect(linked.tree).toBe(limited)
    expect(fetchTree).toHaveBeenCalledOnce()
  })
})

describe('getRepoRef', () => {
  it('prefers the linked ref', () => {
    expect(getRepoRef({ defaultBranch: 'main' })).toBe('main')
    expect(getRepoRef({ defaultBranch: 'main', ref: 'dev' })).toBe('dev')
  })
})
