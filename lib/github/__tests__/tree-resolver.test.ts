import { describe, expect, it, vi } from 'vitest'
import type { RepoTree } from '@/types/repository'
import { resolveRepoTree } from '../tree-resolver'
import { GitHubError } from '../errors'
import { ResponseBodyTooLargeError } from '@/lib/api/json-body'

const blob = (path: string, sha = path): RepoTree['tree'][number] => ({ path, sha, mode: '100644', type: 'blob', size: 1 })
const dir = (path: string, sha = path): RepoTree['tree'][number] => ({ path, sha, mode: '040000', type: 'tree' })
const tree = (sha: string, items: RepoTree['tree'], truncated = false): RepoTree => ({ sha, tree: items, truncated })

describe('resolveRepoTree', () => {
  it('returns the recursive root directly when complete', async () => {
    const fetchTree = vi.fn().mockResolvedValue(tree('root', [blob('b'), blob('a')]))
    await expect(resolveRepoTree('main', fetchTree)).resolves.toMatchObject({
      status: 'complete', requestCount: 1, truncated: false,
      tree: [{ path: 'a' }, { path: 'b' }],
    })
  })

  it('splits only truncated children, prefixes and deduplicates entries', async () => {
    const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (sha === 'main' && recursive) return tree('root', [blob('src/a.ts', 'a')], true)
      if (sha === 'root' && !recursive) return tree('root', [dir('src', 'src'), dir('docs', 'docs')])
      if (sha === 'src' && recursive) return tree('src', [blob('a.ts', 'a'), dir('deep', 'deep')], true)
      if (sha === 'src' && !recursive) return tree('src', [blob('a.ts', 'a'), dir('deep', 'deep')])
      if (sha === 'docs' && recursive) return tree('docs', [blob('readme.md', 'readme')])
      if (sha === 'deep' && recursive) return tree('deep', [blob('b.ts', 'b')])
      throw new Error(`unexpected ${sha} ${recursive}`)
    })

    const result = await resolveRepoTree('main', fetchTree)
    expect(result).toMatchObject({ status: 'complete', requestCount: 6 })
    expect(result.tree.map(item => item.path)).toEqual([
      'docs', 'docs/readme.md', 'src', 'src/a.ts', 'src/deep', 'src/deep/b.ts',
    ])
    expect(fetchTree).not.toHaveBeenCalledWith(expect.objectContaining({ sha: 'docs', recursive: false }))
  })

  describe('when GitHub cuts the listing off and the whole commit can be listed', () => {
    const SHA = 'a'.repeat(40)
    const unsized = (path: string, sha = path) => ({ path, sha, mode: '100644', type: 'blob' as const })
    const cutOff = tree(SHA, [dir('src'), blob('src/a.ts', 'a')], true)
    /** Answers the folder walk, which is used when the whole commit cannot be listed. */
    const folders = () => vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (sha === 'main') return cutOff
      if (sha === SHA && !recursive) return tree(SHA, [dir('src')])
      if (sha === 'src') return tree('src', [blob('a.ts', 'a'), blob('b.ts', 'b')])
      throw new Error(`unexpected ${sha} ${recursive}`)
    })

    it('needs one more request, and keeps the file sizes that are known', async () => {
      const fetchTree = folders()
      const fetchWholeTree = vi.fn(async () => ({
        tree: tree(SHA, [dir('src'), unsized('src/a.ts', 'a'), unsized('src/b.ts', 'b')]), bytes: 10,
      }))

      await expect(resolveRepoTree('main', fetchTree, { fetchWholeTree })).resolves.toEqual({
        status: 'complete', sha: SHA, truncated: false, requestCount: 2,
        tree: [dir('src'), blob('src/a.ts', 'a'), unsized('src/b.ts', 'b')],
      })
      expect(fetchWholeTree).toHaveBeenCalledWith({ sha: SHA, signal: expect.any(AbortSignal) })
      expect(fetchTree).toHaveBeenCalledTimes(1)
    })

    it.each<[string, () => Promise<{ tree: RepoTree; bytes: number }>]>([
      ['fails', async () => { throw new Error('Git is down') }],
      ['is too large', async () => { throw new ResponseBodyTooLargeError(1) }],
      ['is cut off as well', async () => ({ tree: tree(SHA, [], true), bytes: 1 })],
    ])('reads folder by folder when that %s', async (_name, fetchWholeTree) => {
      const result = await resolveRepoTree('main', folders(), { fetchWholeTree })

      expect(result).toMatchObject({ status: 'complete', requestCount: 4 })
      expect(result).not.toHaveProperty('failureDetails')
      expect(result.tree.map(item => item.path)).toEqual(['src', 'src/a.ts', 'src/b.ts'])
    })

    // A partial tree without a passing cause is shared through the CDN for minutes.
    it('reports that failure when the tree stays partial, because the next try may succeed', async () => {
      const fetchWholeTree = async () => { throw new Error('Git is down') }
      await expect(resolveRepoTree('main', folders(), { fetchWholeTree, maxRequests: 3 })).resolves.toMatchObject({
        status: 'partial', reasons: ['request-budget-exceeded', 'fetch-failed'],
        // The page shows a detail when there are no files, and the folder that is missing says more.
        failureDetails: [{ path: 'src', reason: 'request-budget-exceeded' }],
      })
    })

    it('does not call a commit that is too large a passing failure', async () => {
      const fetchWholeTree = async () => { throw new ResponseBodyTooLargeError(1) }
      await expect(resolveRepoTree('main', folders(), { fetchWholeTree, maxRequests: 3 })).resolves.toMatchObject({
        status: 'partial', reasons: ['request-budget-exceeded'],
      })
    })

    it('does not ask for the whole commit when the listing is complete', async () => {
      const fetchWholeTree = vi.fn()
      await resolveRepoTree('main', vi.fn().mockResolvedValue(tree(SHA, [blob('a')])), { fetchWholeTree })
      expect(fetchWholeTree).not.toHaveBeenCalled()
    })

    it('reports a commit with more entries than the limit as partial', async () => {
      const fetchWholeTree = async () => ({ tree: tree(SHA, ['a', 'b', 'c', 'd'].map(path => unsized(path))), bytes: 1 })
      await expect(resolveRepoTree('main', folders(), { fetchWholeTree, maxEntries: 4 })).resolves.toMatchObject({
        status: 'partial', reasons: ['limit-exceeded'], requestCount: 2, tree: { length: 4 },
      })
    })

    it('stops when the caller gives up', async () => {
      const caller = new AbortController()
      const reason = new DOMException('Client disconnected', 'AbortError')
      const fetchWholeTree = async () => { caller.abort(reason); throw reason }
      await expect(resolveRepoTree('main', folders(), { fetchWholeTree, signal: caller.signal })).rejects.toBe(reason)
    })
  })

  describe('when the recursive root is too large to read', () => {
    const LIMIT = 100
    type Fetched = { tree: RepoTree; bytes: number }
    /** Folders `docs` and `src` next to a file, by SHA. The root has no readable recursive listing. */
    const readFolders = (sha: string, recursive: boolean): Fetched => {
      if (sha === 'main' && !recursive) {
        return { tree: tree('root-sha', [blob('readme.md'), dir('docs'), dir('src')]), bytes: 10 }
      }
      if (sha === 'docs' && recursive) return { tree: tree('docs', [blob('guide.md')]), bytes: 10 }
      if (sha === 'src' && recursive) return { tree: tree('src', [blob('a.ts')]), bytes: 10 }
      throw new Error(`unexpected ${sha} ${recursive}`)
    }

    it.each<[string, () => Fetched]>([
      ['the reader gives up', () => { throw new ResponseBodyTooLargeError(LIMIT) }],
      ['the size is known afterwards', () => ({ tree: tree('root-sha', [blob('ignored.ts')]), bytes: LIMIT + 1 })],
    ])('reads it folder by folder when %s', async (_name, readRoot) => {
      const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => (
        sha === 'main' && recursive ? readRoot() : readFolders(sha, recursive)
      ))

      const result = await resolveRepoTree('main', fetchTree, { maxResponseBytes: LIMIT })

      // The refused request counts, because the rate limit of the route charges `requestCount`.
      expect(result).toMatchObject({ status: 'complete', sha: 'root-sha', truncated: false, requestCount: 4 })
      expect(fetchTree).toHaveBeenCalledTimes(4)
      expect(result.tree.map(item => item.path)).toEqual(['docs', 'docs/guide.md', 'readme.md', 'src', 'src/a.ts'])
    })

    it('splits a folder that is too large as well', async () => {
      const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
        if ((sha === 'main' || sha === 'src') && recursive) throw new ResponseBodyTooLargeError(LIMIT)
        if (sha === 'src') return { tree: tree('src', [blob('a.ts'), dir('deep')]), bytes: 10 }
        if (sha === 'deep') return { tree: tree('deep', [blob('b.ts')]), bytes: 10 }
        return readFolders(sha, recursive)
      })

      const result = await resolveRepoTree('main', fetchTree, { maxResponseBytes: LIMIT })

      expect(result).toMatchObject({ status: 'complete', requestCount: 6 })
      expect(result.tree.map(item => item.path)).toEqual(expect.arrayContaining(['src/a.ts', 'src/deep/b.ts']))
    })

    it('charges what was read of it to the byte budget', async () => {
      const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
        if (sha === 'main' && recursive) throw new ResponseBodyTooLargeError(LIMIT)
        return readFolders(sha, recursive)
      })

      const result = await resolveRepoTree('main', fetchTree, {
        maxResponseBytes: LIMIT,
        maxTotalResponseBytes: LIMIT + 5,
      })

      expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'], tree: [], requestCount: 2 })
    })

    it('keeps the request budget', async () => {
      const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
        if (sha === 'main' && recursive) throw new ResponseBodyTooLargeError(LIMIT)
        return readFolders(sha, recursive)
      })

      const result = await resolveRepoTree('main', fetchTree, { maxResponseBytes: LIMIT, maxRequests: 3 })

      expect(result).toMatchObject({
        status: 'partial', requestCount: 3, reasons: ['request-budget-exceeded'], failedSubtrees: ['src'],
      })
      expect(result.tree.map(item => item.path)).toEqual(['docs', 'docs/guide.md', 'readme.md', 'src'])
    })
  })

  it('keeps only the fields RepoLens uses', async () => {
    const item = { ...blob('a.ts'), url: 'https://api.github.com/repos/acme/repo/git/blobs/a' }
    const result = await resolveRepoTree('main', async () => tree('root', [item, dir('src')], false))
    expect(result.tree).toStrictEqual([blob('a.ts'), dir('src')])
  })

  it('caps requests including the initial request and reports unresolved subtrees', async () => {
    const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (recursive) return tree(sha, [blob('known.ts')], true)
      return tree(sha, [dir('next', `${sha}-next`)])
    })
    const result = await resolveRepoTree('root', fetchTree, { maxRequests: 5 })
    expect(result.status).toBe('partial')
    expect(result.requestCount).toBe(5)
    if (result.status === 'partial') {
      expect(result.reasons).toEqual(['request-budget-exceeded'])
      expect(result.failureDetails.every(detail => detail.reason === 'request-budget-exceeded')).toBe(true)
      expect(result.failedSubtrees.length).toBeGreaterThan(0)
    }
  })

  it('does not relabel a pure child fetch failure as truncation', async () => {
    const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (sha === 'root' && recursive) return tree('root-sha', [], true)
      if (sha === 'root-sha' && !recursive) return tree('root-sha', [dir('src', 'src')])
      throw new Error('child unavailable')
    })

    const result = await resolveRepoTree('root', fetchTree)
    expect(result).toMatchObject({ status: 'partial', reasons: ['fetch-failed'], failedSubtrees: ['src'] })
    if (result.status === 'partial') {
      expect(result.failureDetails).toEqual([
        { path: 'src', reason: 'fetch-failed', message: 'Tree request failed' },
      ])
    }
  })

  it('never reports raw upstream text, such as an HTML body that failed to parse', async () => {
    const fetchTree = vi.fn(async () => {
      throw new SyntaxError('Unexpected token \'<\', "<html>secret-upstream" is not valid JSON')
    })

    const result = await resolveRepoTree('root', fetchTree)

    expect(JSON.stringify(result)).not.toContain('secret-upstream')
    if (result.status === 'partial') {
      expect(result.failureDetails).toEqual([{ path: '.', reason: 'fetch-failed', message: 'Tree request failed' }])
    }
  })

  it('reports the fixed message of a typed GitHub error', async () => {
    const fetchTree = vi.fn(async () => {
      throw new GitHubError('rate_limited', { resource: 'tree', upstreamMessage: 'secret-upstream' })
    })

    const result = await resolveRepoTree('root', fetchTree)

    expect(JSON.stringify(result)).not.toContain('secret-upstream')
    if (result.status === 'partial') {
      expect(result.failureDetails[0].message).toBe(new GitHubError('rate_limited', { resource: 'tree' }).message)
    }
  })

  it('says that a repository without commits is empty', async () => {
    const fetchTree = vi.fn(async () => {
      throw new GitHubError('invalid', { resource: 'tree', upstreamStatus: 409 })
    })

    await expect(resolveRepoTree('main', fetchTree)).resolves.toMatchObject({
      status: 'partial',
      failureDetails: [{ path: '.', reason: 'fetch-failed', message: 'This repository is empty.' }],
    })
  })

  it('never promotes a truncated shallow response to complete', async () => {
    const fetchTree = vi.fn()
      .mockResolvedValueOnce(tree('root', [blob('known.ts')], true))
      .mockResolvedValueOnce(tree('root', [blob('known.ts')], true))
    const result = await resolveRepoTree('root', fetchTree)
    expect(result).toMatchObject({
      status: 'partial',
      failedSubtrees: ['.'],
      reasons: expect.arrayContaining(['truncated']),
    })
  })

  it('never exceeds four concurrent upstream requests', async () => {
    let active = 0
    let maxActive = 0
    const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (sha === 'root' && recursive) return tree('root-sha', [], true)
      if (sha === 'root-sha' && !recursive) {
        return tree('root-sha', Array.from({ length: 8 }, (_, index) => dir(`d${index}`, `d${index}`)))
      }
      active++
      maxActive = Math.max(maxActive, active)
      await new Promise(resolve => setTimeout(resolve, 0))
      active--
      return tree(sha, [blob('file.ts')])
    })

    const result = await resolveRepoTree('root', fetchTree)
    expect(result.status).toBe('complete')
    expect(maxActive).toBe(4)
  })

  it('returns discovered partial entries when the wall budget expires', async () => {
    let clock = 0
    const fetchTree = vi.fn(async () => {
      clock = 26
      return tree('root', [blob('known.ts')], true)
    })
    const result = await resolveRepoTree('root', fetchTree, { timeoutMs: 25, now: () => clock })
    expect(result).toMatchObject({
      status: 'partial',
      requestCount: 1,
      reasons: expect.arrayContaining(['time-budget-exceeded']),
      failedSubtrees: ['.'],
      tree: [expect.objectContaining({ path: 'known.ts' })],
    })
  })

  it('does not report complete when an otherwise complete response arrives after the wall budget', async () => {
    let clock = 0
    const fetchTree = vi.fn(async () => {
      clock = 26
      return tree('root', [blob('known.ts')])
    })

    await expect(resolveRepoTree('root', fetchTree, { timeoutMs: 25, now: () => clock })).resolves.toMatchObject({
      status: 'partial',
      requestCount: 1,
      reasons: expect.arrayContaining(['time-budget-exceeded']),
      failedSubtrees: ['.'],
      tree: [expect.objectContaining({ path: 'known.ts' })],
    })
  })

  it('marks the correctly prefixed child failed when its response arrives after the deadline', async () => {
    let clock = 0
    const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (sha === 'root' && recursive) return tree('root-sha', [], true)
      if (sha === 'root-sha' && !recursive) return tree('root-sha', [dir('src', 'src')])
      clock = 26
      return tree('src', [blob('late.ts')])
    })

    const result = await resolveRepoTree('root', fetchTree, { timeoutMs: 25, now: () => clock })
    expect(result).toMatchObject({
      status: 'partial',
      reasons: ['time-budget-exceeded'],
      failedSubtrees: ['src'],
      tree: expect.arrayContaining([expect.objectContaining({ path: 'src/late.ts' })]),
    })
  })

  it('enforces the wall deadline when an upstream fetch ignores AbortSignal', async () => {
    vi.useFakeTimers()
    try {
      const pending = resolveRepoTree('root', () => new Promise<RepoTree>(() => {}), { timeoutMs: 25 })
      await vi.advanceTimersByTimeAsync(25)
      await expect(pending).resolves.toMatchObject({
        status: 'partial',
        requestCount: 1,
        reasons: ['time-budget-exceeded'],
        failedSubtrees: ['.'],
      })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves caller AbortError semantics and clears the deadline timer', async () => {
    vi.useFakeTimers()
    try {
      const controller = new AbortController()
      const pending = resolveRepoTree(
        'root',
        () => new Promise<RepoTree>(() => {}),
        { signal: controller.signal, timeoutMs: 25_000 },
      )
      controller.abort(new DOMException('cancelled by caller', 'AbortError'))

      await expect(pending).rejects.toMatchObject({ name: 'AbortError', message: 'cancelled by caller' })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('propagates caller aborts instead of synthesizing a partial result', async () => {
    const controller = new AbortController()
    const fetchTree = vi.fn(async () => {
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    await expect(resolveRepoTree('root', fetchTree, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('returns a partial result when aggregate response bytes exceed the ceiling', async () => {
    const fetchTree = vi.fn().mockResolvedValue({ tree: tree('root', [blob('known.ts')]), bytes: 11 })

    const result = await resolveRepoTree('root', fetchTree, { maxTotalResponseBytes: 10 })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'], tree: [] })
  })

  it('returns a partial result when unique entries exceed the ceiling', async () => {
    const fetchTree = vi.fn().mockResolvedValue({
      tree: tree('root', [blob('a.ts'), blob('b.ts')]),
      bytes: 1,
    })

    const result = await resolveRepoTree('root', fetchTree, { maxEntries: 1 })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'], tree: [{ path: 'a.ts' }] })
  })

  it('aborts concurrent tree work as soon as a response limit is reached', async () => {
    const observedSignals: AbortSignal[] = []
    const fetchTree = vi.fn(async ({ sha, recursive, signal }: { sha: string; recursive: boolean; signal: AbortSignal }) => {
      observedSignals.push(signal)
      if (sha === 'root' && recursive) return { tree: tree('root', [], true), bytes: 1 }
      if (sha === 'root' && !recursive) return {
        tree: tree('root', [dir('a', 'a'), dir('b', 'b')]),
        bytes: 1,
      }
      if (sha === 'a') return { tree: tree('a', [blob('a.ts')]), bytes: 100 }
      return new Promise<never>((_, reject) => {
        const rejectAbort = () => reject(signal.reason ?? new DOMException('aborted', 'AbortError'))
        if (signal.aborted) rejectAbort()
        else signal.addEventListener('abort', rejectAbort, { once: true })
      })
    })

    const result = await resolveRepoTree('root', fetchTree, { maxTotalResponseBytes: 10 })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'] })
    expect(observedSignals.some((signal) => signal.aborted)).toBe(true)
  })

  it('settles an in-flight request immediately when a limit aborts an uncooperative fetch', async () => {
    vi.useFakeTimers()
    try {
      let resolveSlow!: (value: { tree: RepoTree; bytes: number }) => void
      const slow = new Promise<{ tree: RepoTree; bytes: number }>((resolve) => { resolveSlow = resolve })
      const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
        if (sha === 'root' && recursive) return { tree: tree('root', [], true), bytes: 1 }
        if (sha === 'root' && !recursive) return { tree: tree('root', [dir('a', 'a'), dir('b', 'b')]), bytes: 1 }
        if (sha === 'a') return { tree: tree('a', [blob('a.ts')]), bytes: 100 }
        return slow
      })

      const pending = resolveRepoTree('root', fetchTree, { maxTotalResponseBytes: 10, timeoutMs: 25_000 })
      await expect(pending).resolves.toMatchObject({ status: 'partial', reasons: ['limit-exceeded'] })
      resolveSlow({ tree: tree('slow', []), bytes: 1 })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('limits normalized UTF-8 path growth caused by subtree prefixes', async () => {
    const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (sha === 'root' && recursive) return { tree: tree('root-sha', [], true), bytes: 1 }
      if (sha === 'root-sha' && !recursive) return {
        tree: tree('root-sha', [dir('abcde', 'child')]),
        bytes: 1,
      }
      return { tree: tree('child', [blob('界')]), bytes: 1 }
    })

    const result = await resolveRepoTree('root', fetchTree, { maxPathBytes: 5 })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'] })
    expect(result.tree).toEqual([{ path: 'abcde', sha: 'child', mode: '040000', type: 'tree' }])
  })

  it('limits aggregate normalized output bytes while merging entries', async () => {
    const fetchTree = vi.fn().mockResolvedValue({
      tree: tree('root', [blob('a.ts')]),
      bytes: 1,
    })

    const result = await resolveRepoTree('root', fetchTree, { maxNormalizedOutputBytes: 1 })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'], tree: [] })
  })

  it('accounts for JSON escaping in the normalized output ceiling', async () => {
    const escapedPath = '\n'.repeat(50)
    const item = blob(escapedPath, 'sha')
    const serializedBytes = new TextEncoder().encode(JSON.stringify(item)).byteLength
    const fetchTree = vi.fn().mockResolvedValue({
      tree: tree('root', [item]),
      bytes: 1,
    })

    const result = await resolveRepoTree('root', fetchTree, {
      maxNormalizedOutputBytes: serializedBytes - 1,
    })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'], tree: [] })
  })

  it('stops inspecting the shallow root as soon as a normalized-output limit is hit', async () => {
    let postLimitTypeReads = 0
    const poison = {
      path: 'poison',
      sha: 'poison',
      mode: '040000',
      get type() {
        postLimitTypeReads++
        return 'tree' as const
      },
    } as RepoTree['tree'][number]
    const fetchTree = vi.fn(async ({ recursive }: { recursive: boolean }) => (
      recursive
        ? { tree: tree('root-sha', [], true), bytes: 1 }
        : { tree: tree('root-sha', [blob('too-large'), poison]), bytes: 1 }
    ))

    const result = await resolveRepoTree('root', fetchTree, { maxNormalizedOutputBytes: 1 })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'] })
    expect(postLimitTypeReads).toBe(0)
  })

  it('stops inspecting a shallow child as soon as a path limit is hit', async () => {
    let postLimitTypeReads = 0
    const poison = {
      path: 'poison',
      sha: 'poison',
      mode: '040000',
      get type() {
        postLimitTypeReads++
        return 'tree' as const
      },
    } as RepoTree['tree'][number]
    const fetchTree = vi.fn(async ({ sha, recursive }: { sha: string; recursive: boolean }) => {
      if (sha === 'root' && recursive) return { tree: tree('root-sha', [], true), bytes: 1 }
      if (sha === 'root-sha' && !recursive) return { tree: tree('root-sha', [dir('a', 'a')]), bytes: 1 }
      if (sha === 'a' && recursive) return { tree: tree('a', [], true), bytes: 1 }
      return { tree: tree('a', [blob('too-long'), poison]), bytes: 1 }
    })

    const result = await resolveRepoTree('root', fetchTree, { maxPathBytes: 5 })

    expect(result).toMatchObject({ status: 'partial', reasons: ['limit-exceeded'] })
    expect(postLimitTypeReads).toBe(0)
  })
})
