import type {
  RepoTree,
  RepoTreeItem,
  ResolvedRepoTree,
  TreeResolutionReason,
} from '@/types/repository'
import { isGitHubError } from './errors'

export const TREE_RESOLUTION_CONCURRENCY = 4
export const TREE_RESOLUTION_MAX_REQUESTS = 32
export const TREE_RESOLUTION_TIMEOUT_MS = 25_000
/**
 * GitHub truncates a recursive listing itself, at about 22 MB for `torvalds/linux`. A larger one is
 * abandoned and treated like a truncated one.
 */
export const TREE_RESOLUTION_MAX_RESPONSE_BYTES = 32 * 1024 * 1024
export const TREE_RESOLUTION_MAX_TOTAL_RESPONSE_BYTES = 96 * 1024 * 1024
export const TREE_RESOLUTION_MAX_ENTRIES = 500_000
export const TREE_RESOLUTION_MAX_PATH_BYTES = 4 * 1024
export const TREE_RESOLUTION_MAX_NORMALIZED_OUTPUT_BYTES = 64 * 1024 * 1024

const UTF8_ENCODER = new TextEncoder()
const FULL_SHA_RE = /^[0-9a-f]{40}$/

export interface TreeFetchRequest {
  sha: string
  recursive: boolean
  signal: AbortSignal
}

/** A tree, and how many bytes the response with it had. */
export interface BoundedTree {
  tree: RepoTree
  bytes: number
}

export type TreeFetchResult = RepoTree | BoundedTree

function isBoundedTreeResult(value: TreeFetchResult): value is BoundedTree {
  return 'bytes' in value && !Array.isArray(value.tree)
}

export interface ResolveTreeOptions {
  signal?: AbortSignal
  /**
   * Lists a whole commit with one request, without file sizes. Used when GitHub cut the recursive
   * listing off. When it fails, the tree is read folder by folder.
   */
  fetchWholeTree?: (request: { sha: string; signal: AbortSignal }) => Promise<TreeFetchResult>
  maxRequests?: number
  timeoutMs?: number
  maxResponseBytes?: number
  maxTotalResponseBytes?: number
  maxEntries?: number
  maxPathBytes?: number
  maxNormalizedOutputBytes?: number
  now?: () => number
}

interface PendingTree {
  sha: string
  prefix: string
}

interface TreeRequestResult {
  tree: RepoTree
  late: boolean
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted', 'AbortError')
}

/** The fields RepoLens uses. GitHub also sends a `url` per entry, over a third of the response. */
function normalizedItem({ path, mode, type, sha, size }: RepoTreeItem, prefix: string): RepoTreeItem {
  return {
    path: prefix ? `${prefix}/${path}` : path,
    mode,
    type,
    sha,
    ...(size !== undefined && { size }),
  }
}

function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength
}

function normalizedItemBytes(item: RepoTreeItem): number {
  // Count the serialized representation so quotes, control characters, and
  // other JSON escapes cannot expand beyond the normalized-output budget.
  return utf8ByteLength(JSON.stringify(item)) + 1
}

function fetchFailureMessage(error: unknown): string {
  // Only typed errors carry a client-safe message; anything else may hold upstream text.
  if (!isGitHubError(error)) return 'Tree request failed'
  // GitHub answers a tree request for a repository without commits with a conflict.
  return error.upstreamStatus === 409 ? 'This repository is empty.' : error.message
}

export async function resolveRepoTree(
  rootSha: string,
  fetchTree: (request: TreeFetchRequest) => Promise<TreeFetchResult>,
  options: ResolveTreeOptions = {},
): Promise<ResolvedRepoTree> {
  const maxRequests = options.maxRequests ?? TREE_RESOLUTION_MAX_REQUESTS
  const timeoutMs = options.timeoutMs ?? TREE_RESOLUTION_TIMEOUT_MS
  const maxResponseBytes = options.maxResponseBytes ?? TREE_RESOLUTION_MAX_RESPONSE_BYTES
  const maxTotalResponseBytes = options.maxTotalResponseBytes ?? TREE_RESOLUTION_MAX_TOTAL_RESPONSE_BYTES
  const maxEntries = options.maxEntries ?? TREE_RESOLUTION_MAX_ENTRIES
  const maxPathBytes = options.maxPathBytes ?? TREE_RESOLUTION_MAX_PATH_BYTES
  const maxNormalizedOutputBytes = options.maxNormalizedOutputBytes ?? TREE_RESOLUTION_MAX_NORMALIZED_OUTPUT_BYTES
  const now = options.now ?? Date.now
  const deadline = now() + timeoutMs
  const entries = new Map<string, RepoTreeItem>()
  const failedSubtrees = new Set<string>()
  const reasons = new Set<TreeResolutionReason>()
  const failureDetails: Array<{ path: string; reason: TreeResolutionReason; message: string }> = []
  let requestCount = 0
  let resolvedSha = rootSha
  let totalResponseBytes = 0
  let normalizedOutputBytes = 0
  let limitHit = false
  /** The whole commit could not be listed, but the next try may succeed. */
  let wholeTreeFailed = false
  const activeControllers = new Set<AbortController>()
  const rejectLimitWaiters = new Set<() => void>()
  const normalizedEntryBytes = new Map<string, number>()

  const markLimit = (path: string, message: string) => {
    if (limitHit) return
    limitHit = true
    reasons.add('limit-exceeded')
    if (!failureDetails.some(detail => detail.path === path && detail.reason === 'limit-exceeded')) {
      failureDetails.push({ path, reason: 'limit-exceeded', message })
    }
    failedSubtrees.add(path)
    for (const controller of activeControllers) controller.abort(new DOMException('Tree resource limit exceeded', 'AbortError'))
    for (const reject of rejectLimitWaiters) reject()
  }

  const merge = (tree: RepoTree, prefix = '') => {
    const prefixBytes = utf8ByteLength(prefix)
    for (const item of tree.tree) {
      if (
        typeof item.path !== 'string'
        || typeof item.mode !== 'string'
        || typeof item.type !== 'string'
        || typeof item.sha !== 'string'
        || (item.size !== undefined && typeof item.size !== 'number')
      ) {
        markLimit(prefix || '.', 'Tree entry contained unsupported data')
        return
      }
      const itemPathBytes = utf8ByteLength(item.path)
      const normalizedPathBytes = prefix ? prefixBytes + 1 + itemPathBytes : itemPathBytes
      if (normalizedPathBytes > maxPathBytes) {
        markLimit(prefix || '.', `Tree path budget of ${maxPathBytes} UTF-8 bytes was exhausted`)
        return
      }
      const prefixed = normalizedItem(item, prefix)
      if (!entries.has(prefixed.path) && entries.size >= maxEntries) {
        markLimit(prefix || '.', `Tree entry budget of ${maxEntries} was exhausted`)
        return
      }
      const replacementBytes = normalizedItemBytes(prefixed)
      const previousBytes = normalizedEntryBytes.get(prefixed.path) ?? 0
      if (normalizedOutputBytes - previousBytes + replacementBytes > maxNormalizedOutputBytes) {
        markLimit(prefix || '.', `Tree normalized output budget of ${maxNormalizedOutputBytes} bytes was exhausted`)
        return
      }
      entries.set(prefixed.path, prefixed)
      normalizedEntryBytes.set(prefixed.path, replacementBytes)
      normalizedOutputBytes = normalizedOutputBytes - previousBytes + replacementBytes
    }
  }

  const addFailure = (path: string, reason: TreeResolutionReason, message: string) => {
    reasons.add(reason)
    if (!failureDetails.some(detail => detail.path === path && detail.reason === reason)) {
      failureDetails.push({ path, reason, message })
    }
  }

  /** With `onFailure`, a failure is passed on and not reported, because the caller has another way to get the entries. */
  const request = async (
    sha: string,
    path: string,
    fetchEntries: (signal: AbortSignal) => Promise<TreeFetchResult>,
    onFailure?: (error: unknown) => void,
  ): Promise<TreeRequestResult | null> => {
    if (options.signal?.aborted) throw abortError(options.signal)
    if (limitHit) return null
    if (requestCount >= maxRequests) {
      addFailure(path, 'request-budget-exceeded', `Tree request budget of ${maxRequests} was exhausted`)
      return null
    }
    const remaining = deadline - now()
    if (remaining <= 0) {
      addFailure(path, 'time-budget-exceeded', `Tree resolution exceeded ${timeoutMs}ms`)
      return null
    }
    requestCount++

    const accept = (tree: RepoTree, bytes: number): TreeRequestResult | null => {
      if (totalResponseBytes + bytes > maxTotalResponseBytes) {
        markLimit(path, `Tree response byte budget of ${maxTotalResponseBytes} was exhausted`)
        return null
      }
      totalResponseBytes += bytes
      const late = now() >= deadline
      if (late) addFailure(path, 'time-budget-exceeded', `Tree resolution exceeded ${timeoutMs}ms`)
      return { tree, late }
    }
    // Like a truncated listing, one that is too large to read is replaced by those of its folders.
    // It was read up to the limit, so that is what it costs.
    const acceptOversized = () => accept({ sha, tree: [], truncated: true }, maxResponseBytes)

    const requestController = new AbortController()
    activeControllers.add(requestController)
    const deadlineMarker = Symbol('tree-resolution-deadline')
    const callerAbortMarker = Symbol('tree-resolution-caller-abort')
    const limitMarker = Symbol('tree-resolution-limit')
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    let onCallerAbort: (() => void) | undefined
    let rejectLimit: (() => void) | undefined
    const limitBoundary = new Promise<never>((_, reject) => {
      rejectLimit = () => reject(limitMarker)
      rejectLimitWaiters.add(rejectLimit)
    })
    const boundary = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        requestController.abort(new DOMException('Tree resolution deadline exceeded', 'TimeoutError'))
        reject(deadlineMarker)
      }, remaining)
      if (options.signal) {
        onCallerAbort = () => {
          requestController.abort(options.signal?.reason)
          reject(callerAbortMarker)
        }
        options.signal.addEventListener('abort', onCallerAbort, { once: true })
      }
    })
    try {
      const fetched = await Promise.race<TreeFetchResult>([
        fetchEntries(requestController.signal),
        boundary,
        limitBoundary,
      ])
      if (limitHit) return null
      const { tree, bytes } = isBoundedTreeResult(fetched) ? fetched : { tree: fetched, bytes: 0 }
      return bytes > maxResponseBytes ? acceptOversized() : accept(tree, bytes)
    } catch (error) {
      if (error === callerAbortMarker || options.signal?.aborted) throw abortError(options.signal!)
      if (error === limitMarker || limitHit) return null
      if (onFailure) {
        onFailure(error)
        return null
      }
      if (error === deadlineMarker || now() >= deadline) {
        addFailure(path, 'time-budget-exceeded', `Tree resolution exceeded ${timeoutMs}ms`)
      } else if (error instanceof Error && error.name === 'ResponseBodyTooLargeError') {
        return acceptOversized()
      } else {
        addFailure(path, 'fetch-failed', fetchFailureMessage(error))
      }
      return null
    } finally {
      if (rejectLimit) rejectLimitWaiters.delete(rejectLimit)
      activeControllers.delete(requestController)
      if (timeoutId !== undefined) clearTimeout(timeoutId)
      if (options.signal && onCallerAbort) options.signal.removeEventListener('abort', onCallerAbort)
    }
  }

  const requestTree = (sha: string, recursive: boolean, path: string) =>
    request(sha, path, signal => fetchTree({ sha, recursive, signal }))

  const sortedEntries = () => [...entries.values()].sort((a, b) => a.path.localeCompare(b.path))

  const completeResult = (): ResolvedRepoTree => ({
    status: 'complete',
    sha: resolvedSha,
    tree: sortedEntries(),
    truncated: false,
    requestCount,
  })

  const partialResult = (): ResolvedRepoTree => {
    // Without a detail: those name the folders that are missing, and why.
    if (wholeTreeFailed) reasons.add('fetch-failed')
    return {
      status: 'partial',
      sha: resolvedSha,
      tree: sortedEntries(),
      truncated: true,
      reasons: [...reasons],
      failureDetails,
      failedSubtrees: [...failedSubtrees].sort(),
      requestCount,
    }
  }

  const initialResult = await requestTree(rootSha, true, '.')
  if (!initialResult) {
    failedSubtrees.add('.')
    return partialResult()
  }
  const initial = initialResult.tree
  resolvedSha = initial.sha
  merge(initial)
  if (limitHit) return partialResult()
  if (initialResult.late) {
    failedSubtrees.add('.')
    return partialResult()
  }
  if (!initial.truncated && !limitHit) return completeResult()

  const { fetchWholeTree } = options
  if (fetchWholeTree && FULL_SHA_RE.test(initial.sha)) {
    const wholeResult = await request(initial.sha, '.', signal => fetchWholeTree({ sha: initial.sha, signal }), (error) => {
      wholeTreeFailed = !(error instanceof Error && error.name === 'ResponseBodyTooLargeError')
    })
    if (wholeResult && !wholeResult.late && !wholeResult.tree.truncated) {
      // The listing that was cut off still knows the sizes of the files it reached.
      const sizes = new Map(initial.tree.map(item => [item.sha, item.size]))
      merge({ ...wholeResult.tree, tree: wholeResult.tree.tree.map(item => ({ ...item, size: sizes.get(item.sha) })) })
      return limitHit ? partialResult() : completeResult()
    }
  }

  const shallowRootResult = limitHit ? null : await requestTree(initial.sha, false, '.')
  if (!shallowRootResult) {
    failedSubtrees.add('.')
  } else {
    const shallowRoot = shallowRootResult.tree
    // An oversized recursive listing is abandoned before its SHA is known.
    resolvedSha = shallowRoot.sha
    merge(shallowRoot)
    if (limitHit) return partialResult()
    if (shallowRootResult.late) {
      failedSubtrees.add('.')
    } else if (shallowRoot.truncated) {
      addFailure('.', 'truncated', 'The shallow root tree response was truncated')
      failedSubtrees.add('.')
    }
    const queue: PendingTree[] = shallowRootResult.late
      ? []
      : shallowRoot.tree
        .filter((item) => item.type === 'tree')
        .map((item) => ({ sha: item.sha, prefix: item.path }))

    while (queue.length > 0 && !limitHit) {
      const batch = queue.splice(0, TREE_RESOLUTION_CONCURRENCY)
      await Promise.all(batch.map(async (task) => {
        if (limitHit) return
        const recursiveResult = await requestTree(task.sha, true, task.prefix)
        if (!recursiveResult) {
          failedSubtrees.add(task.prefix)
          return
        }
        const recursiveTree = recursiveResult.tree
        merge(recursiveTree, task.prefix)
        if (limitHit) return
        if (recursiveResult.late) {
          failedSubtrees.add(task.prefix)
          return
        }
        if (!recursiveTree.truncated) return

        const shallowResult = limitHit ? null : await requestTree(task.sha, false, task.prefix)
        if (!shallowResult) {
          failedSubtrees.add(task.prefix)
          return
        }
        const shallowTree = shallowResult.tree
        merge(shallowTree, task.prefix)
        if (limitHit) return
        if (shallowResult.late) {
          failedSubtrees.add(task.prefix)
          return
        }
        if (shallowTree.truncated) {
          addFailure(task.prefix, 'truncated', 'The shallow subtree response was truncated')
          failedSubtrees.add(task.prefix)
        }
        for (const child of shallowTree.tree) {
          if (child.type === 'tree') {
            queue.push({ sha: child.sha, prefix: `${task.prefix}/${child.path}` })
          }
        }
      }))
    }
  }

  const isComplete = !limitHit && failedSubtrees.size === 0 && reasons.size === 0
  return isComplete ? completeResult() : partialResult()
}
