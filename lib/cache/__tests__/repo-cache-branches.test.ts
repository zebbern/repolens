import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import type { FileNode, RepositoryCoverage } from '@/types/repository'
import { IDBContentStore } from '@/lib/code/content-store'
import { withCacheMutationLock } from '../cache-mutation-lock'
import { installFakeWebLocks } from './fake-web-lock-manager'
import {
  REPO_CACHE_SCHEMA_VERSION,
  clearCachedRepo,
  getCachedRepo,
  getContentStoreKey,
  listCachedRepos,
  publishCachedRepo,
  setCachedRepo,
  withHydratedCachedRepo,
} from '../repo-cache'

const FILE = 'index.ts'
const TREE: FileNode[] = [{ name: FILE, path: FILE, type: 'file' }]
const COVERAGE: RepositoryCoverage = {
  treeStatus: 'complete',
  supportedFiles: { discovered: 1, loaded: 1 },
  failures: { count: 0, samples: [] },
  failedSubtrees: { count: 0, samples: [] },
  mode: 'full',
}

/** Write the content records of one tree, as indexing a 50-250 MB repository does. */
async function writeContent(sha: string, content: string, repo = 'repo'): Promise<string> {
  const storeKey = getContentStoreKey('owner', repo, sha)
  await withCacheMutationLock(undefined, async lease => {
    const store = new IDBContentStore(storeKey, lease.signal, { kind: 'coordinated', lease })
    store.put(FILE, content)
    await store.flush()
  })
  return storeKey
}

/** Cache a branch and return the store that a tab showing it keeps reading from. */
async function openBranch(ref: string | undefined, sha: string, content: string, repo = 'repo'): Promise<IDBContentStore> {
  const storeKey = await writeContent(sha, content, repo)
  await withCacheMutationLock(undefined, lease => publishCachedRepo(
    lease, 'owner', repo, sha,
    { kind: 'idb', storeKey, files: [{ path: FILE, lineCount: 1 }] },
    TREE, COVERAGE, { ref },
  ))
  return new IDBContentStore(storeKey, undefined, { kind: 'disabled' })
}

async function writeRawManifest(value: unknown): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('repolens-cache', 2)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('repos', 'readwrite')
    transaction.objectStore('repos').put(value)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
  db.close()
}

describe('repository cache with several branches', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    globalThis.IDBKeyRange = IDBKeyRange
    installFakeWebLocks()
  })

  it('keeps the contents an open tab reads when another branch is opened', async () => {
    const mainTab = await openBranch(undefined, 'sha-main', 'on main')
    const devTab = await openBranch('dev', 'sha-dev', 'on dev')

    expect(await mainTab.get(FILE)).toBe('on main')
    expect(await devTab.get(FILE)).toBe('on dev')
    expect((await getCachedRepo('owner', 'repo'))?.sha).toBe('sha-main')
    expect((await getCachedRepo('owner', 'repo', { ref: 'dev' }))?.sha).toBe('sha-dev')
  })

  it('replaces only the contents of the branch that moved', async () => {
    const mainTab = await openBranch(undefined, 'sha-main', 'on main')
    const oldDev = await openBranch('dev', 'sha-dev', 'old dev')
    const newDev = await openBranch('dev', 'sha-dev-2', 'new dev')

    expect(await mainTab.get(FILE)).toBe('on main')
    expect(await oldDev.get(FILE)).toBeNull()
    expect(await newDev.get(FILE)).toBe('new dev')
  })

  it('lists each branch and removes only the requested one', async () => {
    const mainTab = await openBranch(undefined, 'sha-main', 'on main')
    const devTab = await openBranch('dev', 'sha-dev', 'on dev')
    expect((await listCachedRepos()).map(entry => entry.ref)).toEqual(expect.arrayContaining([undefined, 'dev']))

    await clearCachedRepo('owner', 'repo', { ref: 'dev' })

    expect(await devTab.get(FILE)).toBeNull()
    expect(await mainTab.get(FILE)).toBe('on main')
    expect((await listCachedRepos()).map(entry => entry.key)).toEqual(['owner/repo'])
  })

  it('keeps contents that a branch with the same files still uses', async () => {
    await openBranch(undefined, 'sha-same', 'shared')
    const releaseTab = await openBranch('release', 'sha-same', 'shared')

    await clearCachedRepo('owner', 'repo')
    expect(await releaseTab.get(FILE)).toBe('shared')

    await openBranch(undefined, 'sha-same', 'shared')
    await openBranch(undefined, 'sha-main-2', 'moved on')
    expect(await releaseTab.get(FILE)).toBe('shared')

    await clearCachedRepo('owner', 'repo', { ref: 'release' })
    expect(await releaseTab.get(FILE)).toBeNull()
  })

  it('serves a cached branch to another ref with the same files', async () => {
    await openBranch(undefined, 'sha-same', 'shared')
    const consume = vi.fn()

    expect(await withHydratedCachedRepo('owner', 'repo', 'sha-same', {}, consume)).toBe(true)
    expect(await withHydratedCachedRepo('owner', 'repo', 'sha-other', {}, consume)).toBe(false)
    expect(consume).toHaveBeenCalledOnce()
  })

  it('finds a branch entry without confusing repositories that share a name prefix', async () => {
    await openBranch(undefined, 'sha-same', 'other repository', 'repo-2')
    await openBranch('dev', 'sha-dev', 'on dev')
    const consume = vi.fn()

    expect(await withHydratedCachedRepo('owner', 'repo', 'sha-same', {}, consume)).toBe(false)
    expect(await withHydratedCachedRepo('owner', 'repo', 'sha-dev', {}, consume)).toBe(true)
    expect(consume.mock.calls[0][0].cached.key).toBe('owner/repo@dev')
  })

  it('counts every branch towards the limit of five and drops the least recently used', async () => {
    const now = vi.spyOn(Date, 'now')
    try {
      const tabs: IDBContentStore[] = []
      for (const [index, ref] of [undefined, 'a', 'b', 'c', 'd', 'e'].entries()) {
        now.mockReturnValue(1_000_000 + index)
        tabs.push(await openBranch(ref, `sha-${index}`, `content ${index}`))
      }

      expect((await listCachedRepos()).map(entry => entry.ref)).toEqual(['e', 'd', 'c', 'b', 'a'])
      expect(await tabs[0].get(FILE)).toBeNull()
      expect(await tabs[1].get(FILE)).toBe('content 1')
    } finally {
      now.mockRestore()
    }
  })

  it('keeps using an entry saved before branches were stored, as the default branch', async () => {
    // Creates the database; the entry under test is written exactly as the old format did.
    await setCachedRepo('owner', 'unrelated', 'sha', [], TREE, COVERAGE)
    const storeKey = await writeContent('sha-main', 'saved earlier')
    await writeRawManifest({
      schemaVersion: REPO_CACHE_SCHEMA_VERSION,
      coverage: COVERAGE,
      complete: true,
      key: 'owner/repo',
      owner: 'owner',
      repo: 'repo',
      sha: 'sha-main',
      timestamp: Date.now(),
      visibility: 'public',
      tree: TREE,
      content: { kind: 'idb', storeKey, files: [{ path: FILE, lineCount: 1 }] },
    })
    const savedEarlier = new IDBContentStore(storeKey, undefined, { kind: 'disabled' })

    await openBranch('dev', 'sha-dev', 'on dev')

    expect(await savedEarlier.get(FILE)).toBe('saved earlier')
    expect(await withHydratedCachedRepo('owner', 'repo', 'sha-main', {}, vi.fn())).toBe(true)

    // A newer default branch replaces the old entry instead of leaving it behind.
    await openBranch(undefined, 'sha-main-2', 'newer')
    expect(await savedEarlier.get(FILE)).toBeNull()
    expect((await listCachedRepos()).filter(entry => entry.repo === 'repo').map(entry => entry.sha).sort())
      .toEqual(['sha-dev', 'sha-main-2'])
  })
})
