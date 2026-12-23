// Lists every file of a commit with one request to GitHub's Git server.
// The request is repeated while GitHub does not answer, and the first answer is used.
//
// GitHub's API cuts a recursive listing off at 100,000 entries or 7 MB. Git has no such limit: this
// asks for the commit and all of its folders but no file content, like
// `git clone --depth 1 --filter=blob:none`. Git does not know file sizes, so entries have none.
//
// Server only: it needs node:zlib, and github.com does not answer Git requests from other origins.

import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { inflateSync } from 'node:zlib'
import { readBoundedBody, ResponseBodyTooLargeError } from '@/lib/api/json-body'
import type { RepoTreeItem } from '@/types/repository'
import { fetchGitHub } from './request-signal'
import {
  type BoundedTree,
  TREE_RESOLUTION_MAX_ENTRIES,
  TREE_RESOLUTION_MAX_NORMALIZED_OUTPUT_BYTES,
  TREE_RESOLUTION_MAX_PATH_BYTES,
  TREE_RESOLUTION_MAX_RESPONSE_BYTES,
} from './tree-resolver'

/** Leaves time to read the tree folder by folder when the Git server does not answer. */
export const GIT_TREE_TIMEOUT_MS = 8_000
/**
 * GitHub answers most requests within 2 seconds, but for some repositories they often hang for 20 or
 * more: about half of them for `torvalds/linux`, also with the real Git client. Another request is
 * started after each of these delays, and the first answer wins. Git requests do not count towards
 * GitHub's API limit.
 */
export const GIT_TREE_ATTEMPT_DELAYS_MS = [0, 1_500, 3_000, 4_500]
/** All folders together, uncompressed. `elastic/kibana` with 175,000 entries needs 8 MB. */
export const GIT_TREE_MAX_UNPACKED_BYTES = 128 * 1024 * 1024

const COMMIT = 1
const TREE = 2
const TAG = 4
const OFFSET_DELTA = 6
const TYPE_NAMES: Record<number, string> = { [COMMIT]: 'commit', [TREE]: 'tree', [TAG]: 'tag' }

interface GitObject {
  type: number
  data: Buffer
}

interface GitTreeOptions {
  token?: string
  signal?: AbortSignal
}

export async function fetchGitTree(
  owner: string,
  repo: string,
  commitSha: string,
  options: GitTreeOptions = {},
): Promise<BoundedTree> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-git-upload-pack-request',
    'Accept': 'application/x-git-upload-pack-result',
    'Git-Protocol': 'version=2',
  }
  if (options.token) {
    // The Git server takes the token as a password.
    headers['Authorization'] = `Basic ${Buffer.from(`x-access-token:${options.token}`).toString('base64')}`
  }

  const response = await fetchFirstAnswer(
    `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.git/git-upload-pack`,
    { method: 'POST', headers, body: buildFetchCommand(commitSha), redirect: 'error' },
    options.signal,
  )
  if (!response.ok) {
    void response.body?.cancel().catch(() => {})
    throw new Error(`The Git server answered with status ${response.status}`)
  }
  const body = await readBoundedBody(response, TREE_RESOLUTION_MAX_RESPONSE_BYTES)
  const objects = readPack(readPackfileSection(Buffer.from(body.buffer, body.byteOffset, body.byteLength)))
  return {
    tree: { sha: commitSha, tree: listEntries(objects, rootTreeSha(objects, commitSha)), truncated: false },
    bytes: body.byteLength,
  }
}

/** Send the request again while there is no answer, and cancel the others once there is one. */
async function fetchFirstAnswer(url: string, init: RequestInit, callerSignal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(GIT_TREE_TIMEOUT_MS)
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
  const controllers = GIT_TREE_ATTEMPT_DELAYS_MS.map(() => new AbortController())
  try {
    const { response, winner } = await Promise.any(controllers.map(async (controller, index) => {
      const attemptSignal = AbortSignal.any([signal, controller.signal])
      const delay = GIT_TREE_ATTEMPT_DELAYS_MS[index]
      if (delay > 0) await sleep(delay, undefined, { signal: attemptSignal })
      return { response: await fetchGitHub(url, { ...init, signal: attemptSignal }), winner: controller }
    }))
    for (const controller of controllers) if (controller !== winner) controller.abort()
    return response
  } catch (error) {
    signal.throwIfAborted()
    throw error instanceof AggregateError ? error.errors[0] : error
  }
}

// ---------------------------------------------------------------------------
// Git protocol v2: https://git-scm.com/docs/protocol-v2
// ---------------------------------------------------------------------------

function packetLine(text: string): string {
  return (text.length + 4).toString(16).padStart(4, '0') + text
}

function buildFetchCommand(commitSha: string): string {
  return [
    packetLine('command=fetch'),
    packetLine('object-format=sha1'),
    '0001',
    packetLine('ofs-delta\n'),
    packetLine('no-progress\n'),
    packetLine(`want ${commitSha}\n`),
    // Without this, the folders of every earlier commit are sent as well.
    packetLine('deepen 1\n'),
    packetLine('filter blob:none\n'),
    packetLine('done\n'),
    '0000',
  ].join('')
}

/** Join the chunks of the `packfile` section, the last one of the response. */
function readPackfileSection(body: Buffer): Buffer {
  const chunks: Buffer[] = []
  let inPackfile = false
  let offset = 0
  while (offset < body.length) {
    const length = Number.parseInt(body.toString('latin1', offset, offset + 4), 16)
    // 0000 to 0002 separate sections and messages.
    if (length < 4) {
      offset += 4
      continue
    }
    if (Number.isNaN(length) || offset + length > body.length) throw new Error('Malformed Git response')
    const line = body.subarray(offset + 4, offset + length)
    offset += length
    if (!inPackfile) {
      if (line.toString('latin1', 0, 4) === 'ERR ') throw new Error('The Git server refused the request')
      inPackfile = line.toString('latin1').trimEnd() === 'packfile'
      continue
    }
    // The first byte names the channel: 1 is data, 2 is progress, 3 is a fatal error.
    if (line[0] === 1) chunks.push(line.subarray(1))
    else if (line[0] === 3) throw new Error('The Git server stopped the transfer')
  }
  return Buffer.concat(chunks)
}

// ---------------------------------------------------------------------------
// Pack format: https://git-scm.com/docs/gitformat-pack
// ---------------------------------------------------------------------------

function readPack(pack: Buffer): Map<string, GitObject> {
  if (pack.length < 12 || pack.toString('latin1', 0, 4) !== 'PACK' || pack.readUInt32BE(4) !== 2) {
    throw new Error('The Git response has no usable pack')
  }
  const byOffset = new Map<number, GitObject>()
  const bySha = new Map<string, GitObject>()
  let unpackedBytes = 0
  const reserve = (bytes: number) => {
    unpackedBytes += bytes
    if (unpackedBytes > GIT_TREE_MAX_UNPACKED_BYTES) {
      throw new ResponseBodyTooLargeError(GIT_TREE_MAX_UNPACKED_BYTES, 'The unpacked Git tree is too large')
    }
  }

  let offset = 12
  const nextByte = () => {
    if (offset >= pack.length) throw new Error('The Git pack ended early')
    return pack[offset++]
  }

  for (let remaining = pack.readUInt32BE(8); remaining > 0; remaining--) {
    const start = offset
    let byte = nextByte()
    const type = (byte >> 4) & 7
    let size = byte & 15
    for (let factor = 16; byte & 128; factor *= 128) {
      byte = nextByte()
      size += (byte & 127) * factor
    }

    let base: GitObject | undefined
    if (type === OFFSET_DELTA) {
      byte = nextByte()
      let distance = byte & 127
      while (byte & 128) {
        byte = nextByte()
        distance = (distance + 1) * 128 + (byte & 127)
      }
      base = byOffset.get(start - distance)
      if (!base) throw new Error('A Git object has no base')
    } else if (!TYPE_NAMES[type]) {
      throw new Error(`Unsupported Git object type ${type}`)
    }

    reserve(size)
    const inflated = inflate(pack.subarray(offset), size)
    offset += inflated.bytesRead
    const object = base ? { type: base.type, data: applyDelta(base.data, inflated.data, reserve) } : { type, data: inflated.data }
    byOffset.set(start, object)
    bySha.set(
      createHash('sha1').update(`${TYPE_NAMES[object.type]} ${object.data.length}\0`).update(object.data).digest('hex'),
      object,
    )
  }
  return bySha
}

/** Inflate the object at the start of `input`, and say how many bytes of the input it took. */
function inflate(input: Buffer, size: number): { data: Buffer; bytesRead: number } {
  const options = { info: true, chunkSize: Math.max(64, size), maxOutputLength: Math.max(1, size) }
  // The types of Node do not cover the result of `info`.
  const { buffer, engine } = inflateSync(input, options) as unknown as {
    buffer: Buffer
    engine: { bytesWritten: number }
  }
  if (buffer.length !== size) throw new Error('A Git object has the wrong size')
  return { data: buffer, bytesRead: engine.bytesWritten }
}

function applyDelta(base: Buffer, delta: Buffer, reserve: (bytes: number) => void): Buffer {
  let offset = 0
  const nextByte = () => {
    if (offset >= delta.length) throw new Error('A Git delta ended early')
    return delta[offset++]
  }
  const readSize = () => {
    let size = 0
    let byte
    let factor = 1
    do {
      byte = nextByte()
      size += (byte & 127) * factor
      factor *= 128
    } while (byte & 128)
    return size
  }
  if (readSize() !== base.length) throw new Error('A Git delta does not match its base')
  const size = readSize()
  reserve(size)

  // Written in place: a list of pieces needs over 100 bytes for each, and a piece can be a single byte.
  const data = Buffer.allocUnsafe(size)
  let written = 0
  const append = (source: Buffer, from: number, length: number) => {
    if (from + length > source.length) throw new Error('A Git delta reads past the end of its source')
    if (written + length > size) throw new Error('A Git delta has the wrong size')
    // For a few bytes, a call to copy() takes longer than the loop.
    if (length < 16) for (let i = 0; i < length; i++) data[written + i] = source[from + i]
    else source.copy(data, written, from, from + length)
    written += length
  }

  while (offset < delta.length) {
    const instruction = nextByte()
    if (instruction & 128) {
      let from = 0
      let length = 0
      for (let i = 0; i < 4; i++) if (instruction & (1 << i)) from += nextByte() * 256 ** i
      for (let i = 0; i < 3; i++) if (instruction & (16 << i)) length += nextByte() * 256 ** i
      append(base, from, length || 0x10000)
    } else {
      if (instruction === 0) throw new Error('A Git delta has an unknown instruction')
      append(delta, offset, instruction)
      offset += instruction
    }
  }
  if (written !== size) throw new Error('A Git delta has the wrong size')
  return data
}

// ---------------------------------------------------------------------------
// Commits and folders
// ---------------------------------------------------------------------------

function rootTreeSha(objects: Map<string, GitObject>, sha: string): string {
  const object = objects.get(sha)
  if (!object) throw new Error('The requested Git object is missing')
  if (object.type === TREE) return sha
  // A commit starts with "tree <sha>", an annotated tag with "object <sha>".
  const target = /^(?:tree|object) ([0-9a-f]{40})\n/.exec(object.data.toString('latin1', 0, 48))?.[1]
  if (!target) throw new Error('Malformed Git object')
  return rootTreeSha(objects, target)
}

/**
 * Walk the folders into a flat list with full paths.
 *
 * The same folder can appear at many paths, so a small pack can describe an endless tree. The walk
 * ends as soon as it has passed a limit of `resolveRepoTree()`, which then reports that limit.
 */
function listEntries(objects: Map<string, GitObject>, rootSha: string): RepoTreeItem[] {
  const entries: RepoTreeItem[] = []
  let pathLengths = 0
  let isOverLimit = false

  const walk = (treeSha: string, prefix: string) => {
    const folder = objects.get(treeSha)
    if (folder?.type !== TREE) throw new Error('A Git folder is missing')
    const { data } = folder
    let offset = 0
    // Each entry is "<mode> <name>\0" followed by the 20 bytes of its SHA.
    while (offset < data.length && !isOverLimit) {
      const space = data.indexOf(0x20, offset)
      const end = data.indexOf(0, space)
      if (space < 0 || end < 0 || end + 21 > data.length) throw new Error('Malformed Git folder')
      const mode = data.toString('latin1', offset, space).padStart(6, '0')
      const path = prefix + data.toString('utf8', space + 1, end)
      const sha = data.toString('hex', end + 1, end + 21)
      offset = end + 21

      const type = mode === '040000' ? 'tree' : mode === '160000' ? 'commit' : 'blob'
      entries.push({ path, mode, type, sha })
      pathLengths += path.length
      isOverLimit = entries.length > TREE_RESOLUTION_MAX_ENTRIES
        || path.length > TREE_RESOLUTION_MAX_PATH_BYTES
        || pathLengths > TREE_RESOLUTION_MAX_NORMALIZED_OUTPUT_BYTES
      if (type === 'tree' && !isOverLimit) walk(sha, `${path}/`)
    }
  }
  walk(rootSha, '')
  return entries
}
