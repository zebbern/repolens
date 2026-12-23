// @vitest-environment node
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchGitTree, GIT_TREE_ATTEMPT_DELAYS_MS, GIT_TREE_MAX_UNPACKED_BYTES } from '../git-tree'
import { TREE_RESOLUTION_MAX_ENTRIES, TREE_RESOLUTION_MAX_PATH_BYTES } from '../tree-resolver'

const sleep = vi.hoisted(() => vi.fn())
vi.mock('node:timers/promises', () => ({ setTimeout: sleep }))

const mockFetch = vi.fn<typeof fetch>()

const COMMIT = 1
const TREE = 2
const TAG = 4
const TYPE_NAMES: Record<number, string> = { [COMMIT]: 'commit', [TREE]: 'tree', [TAG]: 'tag' }
const BLOB_SHA = 'b'.repeat(40)

interface PackObject { sha: string; bytes: Buffer }

/** The type and size in front of each object. */
function objectHeader(type: number, size: number): Buffer {
  const bytes = [(type << 4) | (size & 15)]
  for (let rest = Math.floor(size / 16); rest > 0; rest = Math.floor(rest / 128)) {
    bytes[bytes.length - 1] |= 128
    bytes.push(rest & 127)
  }
  return Buffer.from(bytes)
}

function shaOf(type: number, data: Buffer): string {
  return createHash('sha1').update(`${TYPE_NAMES[type]} ${data.length}\0`).update(data).digest('hex')
}

function packObject(type: number, content: Buffer | string): PackObject {
  const data = Buffer.from(content)
  return { sha: shaOf(type, data), bytes: Buffer.concat([objectHeader(type, data.length), deflateSync(data)]) }
}

const folderData = (entries: Array<[mode: string, name: string, sha: string]>) =>
  Buffer.concat(entries.flatMap(([mode, name, sha]) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')]))
const folder = (...entries: Array<[mode: string, name: string, sha: string]>) => packObject(TREE, folderData(entries))
const commit = (tree: PackObject) => packObject(COMMIT, `tree ${tree.sha}\nauthor A <a@example.com> 0 +0000\n\nmessage\n`)

function pack(objects: PackObject[], count = objects.length): Buffer {
  const header = Buffer.alloc(12)
  header.write('PACK')
  header.writeUInt32BE(2, 4)
  header.writeUInt32BE(count, 8)
  return Buffer.concat([header, ...objects.map(object => object.bytes), Buffer.alloc(20)])
}

const line = (content: Buffer | string) => {
  const data = Buffer.from(content)
  return Buffer.concat([Buffer.from((data.length + 4).toString(16).padStart(4, '0')), data])
}

/** A protocol v2 answer that sends the pack in small chunks, with progress in between. */
function answer(packData: Buffer): Response {
  const chunks: Buffer[] = []
  for (let i = 0; i < packData.length; i += 50) {
    chunks.push(line(Buffer.concat([Buffer.from([1]), packData.subarray(i, i + 50)])), line('\x02Counting objects'))
  }
  return new Response(new Uint8Array(Buffer.concat([
    line('shallow-info\n'), line(`shallow ${'c'.repeat(40)}`), Buffer.from('0001'),
    line('packfile\n'), ...chunks, Buffer.from('0000'),
  ])))
}

describe('fetchGitTree', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch)
    mockFetch.mockReset()
    // No other request is started, unless a test says so.
    sleep.mockReset().mockImplementation(() => new Promise(() => {}))
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const paths = async (sha: string) => (await fetchGitTree('acme', 'repo', sha)).tree.tree.map(item => item.path)

  it('lists all folders of a commit like the GitHub API does, without sizes', async () => {
    const deep = folder(['100644', 'ünï.ts', BLOB_SHA])
    const src = folder(['100755', 'run.sh', BLOB_SHA], ['40000', 'deep', deep.sha])
    const root = folder(['120000', 'link', BLOB_SHA], ['40000', 'src', src.sha], ['160000', 'vendor', BLOB_SHA])
    const head = commit(root)
    const response = answer(pack([head, root, src, deep]))
    const bytes = (await response.clone().arrayBuffer()).byteLength
    mockFetch.mockResolvedValue(response)

    await expect(fetchGitTree('acme', 'repo', head.sha)).resolves.toEqual({
      bytes,
      tree: {
        sha: head.sha,
        truncated: false,
        tree: [
          { path: 'link', mode: '120000', type: 'blob', sha: BLOB_SHA },
          { path: 'src', mode: '040000', type: 'tree', sha: src.sha },
          { path: 'src/run.sh', mode: '100755', type: 'blob', sha: BLOB_SHA },
          { path: 'src/deep', mode: '040000', type: 'tree', sha: deep.sha },
          { path: 'src/deep/ünï.ts', mode: '100644', type: 'blob', sha: BLOB_SHA },
          { path: 'vendor', mode: '160000', type: 'commit', sha: BLOB_SHA },
        ],
      },
    })
  })

  it('asks for the folders of one commit only, and sends a token as a password', async () => {
    const root = folder(['100644', 'a.ts', BLOB_SHA])
    const head = commit(root)
    mockFetch.mockImplementation(async () => answer(pack([head, root])))

    await fetchGitTree('acme', 'repo', head.sha)
    await fetchGitTree('acme', 'repo', head.sha, { token: 'secret' })

    const [[url, anonymous], [, withToken]] = mockFetch.mock.calls
    expect(url).toBe('https://github.com/acme/repo.git/git-upload-pack')
    expect(anonymous!.body).toContain(`want ${head.sha}\n`)
    expect(anonymous!.body).toContain('deepen 1\n')
    expect(anonymous!.body).toContain('filter blob:none\n')
    expect(new Headers(anonymous!.headers).get('Authorization')).toBeNull()
    expect(new Headers(withToken!.headers).get('Authorization')).toBe(`Basic ${btoa('x-access-token:secret')}`)
  })

  it('rebuilds a folder that is stored as a difference to another one', async () => {
    const baseData = folderData([['100644', 'a.ts', BLOB_SHA], ['100644', 'b.ts', BLOB_SHA]])
    const base = packObject(TREE, baseData)
    const added = folderData([['100644', 'c.ts', BLOB_SHA]])
    const targetData = Buffer.concat([baseData, added])
    const delta = Buffer.concat([
      // Both sizes, "copy all of the base", "insert the new entry".
      Buffer.from([baseData.length, targetData.length, 0b10010000, baseData.length, added.length]), added,
    ])
    const target: PackObject = {
      sha: shaOf(TREE, targetData),
      bytes: Buffer.concat([objectHeader(6, delta.length), Buffer.from([base.bytes.length]), deflateSync(delta)]),
    }
    const root = folder(['40000', 'new', target.sha], ['40000', 'old', base.sha])
    const head = commit(root)
    mockFetch.mockResolvedValue(answer(pack([head, root, base, target])))

    await expect(paths(head.sha)).resolves.toEqual([
      'new', 'new/a.ts', 'new/b.ts', 'new/c.ts', 'old', 'old/a.ts', 'old/b.ts',
    ])
  })

  it('follows an annotated tag to its commit', async () => {
    const root = folder(['100644', 'a.ts', BLOB_SHA])
    const head = commit(root)
    const tag = packObject(TAG, `object ${head.sha}\ntype commit\ntag v1\n`)
    mockFetch.mockResolvedValue(answer(pack([tag, head, root])))

    await expect(paths(tag.sha)).resolves.toEqual(['a.ts'])
  })

  describe('rejects an answer it cannot trust', () => {
    const root = folder(['40000', 'src', BLOB_SHA])
    const head = commit(root)
    const whole = pack([head, root])

    it.each<[string, () => Response]>([
      ['an HTTP error', () => new Response('Not found', { status: 404 })],
      ['a refused request', () => new Response(new Uint8Array(line('ERR access denied')))],
      ['a transfer that stopped', () => new Response(new Uint8Array(Buffer.concat([line('packfile\n'), line('\x03fatal')])))],
      ['an HTML page', () => new Response('<!DOCTYPE html>')],
      ['an answer without a pack', () => new Response('0000')],
      ['a pack that ends early', () => answer(whole.subarray(0, 40))],
      ['fewer objects than announced', () => answer(pack([head], 9))],
      ['a folder that is missing', () => answer(whole)],
      ['a commit that is missing', () => answer(pack([root]))],
    ])('%s', async (_name, respond) => {
      mockFetch.mockImplementation(async () => respond())
      await expect(fetchGitTree('acme', 'repo', head.sha)).rejects.toThrow()
    })

    it('an object that would take too much memory, before it is unpacked', async () => {
      const huge = { sha: '', bytes: Buffer.concat([objectHeader(TREE, GIT_TREE_MAX_UNPACKED_BYTES + 1), deflateSync('')]) }
      mockFetch.mockResolvedValue(answer(pack([huge])))
      await expect(fetchGitTree('acme', 'repo', head.sha)).rejects.toThrow('too large')
    })
  })

  describe('ends the walk one step past a limit, so that the resolver reports it', () => {
    it('for a small pack that describes billions of files', async () => {
      let child = folder(['100644', 'file', BLOB_SHA])
      const objects = [child]
      for (let level = 0; level < 10; level++) {
        child = folder(...Array.from({ length: 10 }, (_, i): [string, string, string] => ['40000', `d${i}`, child.sha]))
        objects.push(child)
      }
      const head = commit(child)
      mockFetch.mockResolvedValue(answer(pack([head, ...objects])))

      const { tree } = await fetchGitTree('acme', 'repo', head.sha)
      expect(tree.tree).toHaveLength(TREE_RESOLUTION_MAX_ENTRIES + 1)
    })

    it('for folders nested deeper than any path may be', async () => {
      let child = folder(['100644', 'file', BLOB_SHA])
      const objects = [child]
      for (let level = 0; level < 100; level++) {
        child = folder(['40000', 'n'.repeat(99), child.sha])
        objects.push(child)
      }
      const head = commit(child)
      mockFetch.mockResolvedValue(answer(pack([head, ...objects])))

      const { tree } = await fetchGitTree('acme', 'repo', head.sha)
      expect(tree.tree).toHaveLength(Math.ceil((TREE_RESOLUTION_MAX_PATH_BYTES + 1) / 100))
    })
  })

  describe('when GitHub does not answer', () => {
    const root = folder(['100644', 'a.ts', BLOB_SHA])
    const head = commit(root)
    const signals = () => mockFetch.mock.calls.map(([, init]) => init!.signal!)
    const hang = (init?: RequestInit) => new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))
    })

    it('asks again, takes the first answer and cancels the other requests', async () => {
      sleep.mockImplementation((delay: number) => delay === GIT_TREE_ATTEMPT_DELAYS_MS[1] ? Promise.resolve() : new Promise(() => {}))
      mockFetch.mockImplementationOnce((_url, init) => hang(init)).mockResolvedValueOnce(answer(pack([head, root])))

      await expect(paths(head.sha)).resolves.toEqual(['a.ts'])

      expect(signals().map(signal => signal.aborted)).toEqual([true, false])
    })

    it('sends one request when GitHub answers at once', async () => {
      mockFetch.mockResolvedValue(answer(pack([head, root])))
      await paths(head.sha)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('stops all requests when the caller gives up', async () => {
      sleep.mockResolvedValue(undefined)
      mockFetch.mockImplementation((_url, init) => hang(init))
      const caller = new AbortController()
      const reason = new DOMException('Client disconnected', 'AbortError')

      const result = fetchGitTree('acme', 'repo', head.sha, { signal: caller.signal })
      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(GIT_TREE_ATTEMPT_DELAYS_MS.length))
      caller.abort(reason)

      await expect(result).rejects.toBe(reason)
      expect(signals().every(signal => signal.aborted)).toBe(true)
    })
  })
})
