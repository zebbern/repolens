import { describe, expect, it, vi } from 'vitest'
import type { PartialRepoTree, ResolvedRepoTree, TreeResolutionReason } from '@/types/repository'
import { gitHubErrorMessage } from '../errors'
import { fetchLinkedTree, getRepoRef, MAX_REF_SEGMENTS } from '../linked-tree'

function complete(ref: string): ResolvedRepoTree {
  return {
    status: 'complete', sha: `${ref}-sha`, truncated: false, requestCount: 1,
    tree: [{ path: 'a.ts', mode: '100644', type: 'blob', sha: 'a', size: 1 }],
  }
}

function failed(message: string, reason: TreeResolutionReason = 'fetch-failed'): PartialRepoTree {
  return {
    status: 'partial', sha: 'x', truncated: true, requestCount: 1, tree: [], reasons: [reason],
    failureDetails: [{ path: '.', reason, message }], failedSubtrees: ['.'],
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
    await expect(fetchLinkedTree({ refSegments: ['dev', 'src'] }, 'main', fetchTree)).rejects.toThrow(/rate limit/i)
    expect(fetchTree).toHaveBeenCalledOnce()
  })

  describe('when no file could be loaded', () => {
    const load = (tree: ResolvedRepoTree) => fetchLinkedTree({}, 'main', async () => tree)

    it.each<[TreeResolutionReason, string, RegExp]>([
      ['fetch-failed', gitHubErrorMessage('rate_limited', { resource: 'tree' }), /^Rate limit exceeded/],
      ['time-budget-exceeded', 'Tree resolution exceeded 25000ms', /took too long to list the files/],
      ['limit-exceeded', 'Tree response byte budget of 1 was exhausted', /too many files to list/],
      ['request-budget-exceeded', 'Tree request budget of 32 was exhausted', /too many files to list/],
    ])('gives the reason for %s', async (reason, message, expected) => {
      await expect(load(failed(message, reason))).rejects.toThrow(expected)
    })

    it('gives the reason when only folder names are known', async () => {
      const limited = gitHubErrorMessage('rate_limited', { resource: 'tree' })
      await expect(load({
        ...failed(limited),
        tree: [{ path: 'src', mode: '040000', type: 'tree', sha: 'src' }],
        failureDetails: [{ path: 'src', reason: 'fetch-failed', message: limited }],
        failedSubtrees: ['src'],
      })).rejects.toThrow(limited)
    })

    it('gives the reason when the default branch of a missing ref fails too', async () => {
      const fetchTree = async (ref: string) => ref === 'gone' ? missing() : failed('', 'limit-exceeded')
      await expect(fetchLinkedTree({ refSegments: ['gone'] }, 'main', fetchTree)).rejects.toThrow(/too many files/)
    })

    it('accepts a complete tree without files', async () => {
      const empty: ResolvedRepoTree = { status: 'complete', sha: 'x', truncated: false, requestCount: 1, tree: [] }
      await expect(load(empty)).resolves.toMatchObject({ tree: empty })
    })

    it('accepts a partial tree that has files', async () => {
      const partial: ResolvedRepoTree = { ...failed('', 'limit-exceeded'), tree: complete('main').tree }
      await expect(load(partial)).resolves.toMatchObject({ tree: partial })
    })
  })
})

describe('getRepoRef', () => {
  it('prefers the linked ref', () => {
    expect(getRepoRef({ defaultBranch: 'main' })).toBe('main')
    expect(getRepoRef({ defaultBranch: 'main', ref: 'dev' })).toBe('dev')
  })
})
