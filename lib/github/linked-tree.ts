// Resolves the branch, tag or commit of a GitHub link against the repository.

import type { GitHubRepo, ResolvedRepoTree } from '@/types/repository'
import { gitHubErrorMessage } from './errors'
import type { ParsedGitHubUrl } from './parser'

/** Longest ref to look for, in slash-separated parts. Each part can cost one request. */
export const MAX_REF_SEGMENTS = 6

const TREE_NOT_FOUND = gitHubErrorMessage('not_found', { resource: 'tree' })

/** The branch, tag or commit whose files are loaded. */
export function getRepoRef(repo: Pick<GitHubRepo, 'defaultBranch' | 'ref'>): string {
  return repo.ref ?? repo.defaultBranch
}

export interface LinkedTree {
  tree: ResolvedRepoTree
  /** The linked ref; unset when it is the default branch. */
  ref?: string
  /** The linked file or folder. */
  path?: string
  /** The linked ref does not exist, so `tree` is the default branch. */
  isRefMissing?: boolean
}

/** Why no file of the tree could be loaded, or undefined when there are files to show. */
function getTreeError(tree: ResolvedRepoTree): string | undefined {
  if (tree.status !== 'partial' || tree.tree.some(item => item.type !== 'tree')) return undefined
  const failure = tree.failureDetails.find(detail => detail.path === '.') ?? tree.failureDetails[0]
  switch (failure?.reason) {
    case 'fetch-failed': return failure.message
    case 'time-budget-exceeded': return 'GitHub took too long to list the files of this repository. Please try again.'
    default: return 'This repository has too many files to list.'
  }
}

/** Whether a link names a ref other than the default branch. */
export function hasLinkedRef(link: Pick<ParsedGitHubUrl, 'refSegments'>, defaultBranch: string): boolean {
  const [first] = link.refSegments ?? []
  if (first === undefined || first === 'HEAD') return false
  const linked = `${link.refSegments!.join('/')}/`
  return !linked.startsWith(`${defaultBranch}/`)
}

/**
 * Fetch the tree a link points to and split the link into a ref and a path.
 *
 * `feat/login/src/app.ts` can be branch `feat` or branch `feat/login`. Git does not allow
 * a repository to have both branches, so the shortest ref that exists is the linked one.
 *
 * Throws the reason when no file could be loaded, so that it is not shown as an empty repository.
 */
export async function fetchLinkedTree(
  link: Pick<ParsedGitHubUrl, 'refSegments' | 'isFile'>,
  defaultBranch: string,
  fetchTree: (ref: string) => Promise<ResolvedRepoTree>,
): Promise<LinkedTree> {
  const segments = link.refSegments ?? []
  const fetchDefaultTree = async () => {
    const tree = await fetchTree(defaultBranch)
    const error = getTreeError(tree)
    if (error !== undefined) throw new Error(error)
    return tree
  }

  if (!hasLinkedRef(link, defaultBranch)) {
    const refLength = segments[0] === 'HEAD' ? 1 : defaultBranch.split('/').length
    return { tree: await fetchDefaultTree(), path: segments.slice(refLength).join('/') || undefined }
  }

  const longest = Math.min(MAX_REF_SEGMENTS, link.isFile ? segments.length - 1 : segments.length)
  for (let length = 1; length <= longest; length++) {
    const ref = segments.slice(0, length).join('/')
    const tree = await fetchTree(ref)
    const error = getTreeError(tree)
    if (error === undefined) return { tree, ref, path: segments.slice(length).join('/') || undefined }
    // Any other failure says nothing about the ref, so guessing on would open the wrong one.
    if (error !== TREE_NOT_FOUND) throw new Error(error)
  }

  return { tree: await fetchDefaultTree(), isRefMissing: true }
}
