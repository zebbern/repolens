// GitHub URL Parser

export interface ParsedGitHubUrl {
  owner: string
  repo: string
  /**
   * Decoded path after `/tree/`, `/blob/`, `/blame/`, `/raw/` or `/commits/`: a branch, tag
   * or commit, then a file or folder. Branch names can contain slashes, so the URL alone
   * does not say where the ref ends (see `fetchLinkedTree`).
   */
  refSegments?: string[]
  /** The link points to a file, so its last segment is never part of the ref. */
  isFile?: boolean
  /** First line of a `#L10` or `#L10-L20` fragment on a file link. */
  line?: number
  /** Number of a `/pull/N` link. */
  pullNumber?: number
  /** The tab that shows what the link points to, when it is not the overview or a file. */
  view?: 'pr-review' | 'git-history'
}

/** GitHub pages that show one file at a ref. */
const FILE_SECTIONS = new Set(['blob', 'blame', 'raw'])

/** Every repository page on github.com that RepoLens accepts as `/owner/repo/<section>`. */
const REPOSITORY_SECTIONS = new Set([
  ...FILE_SECTIONS,
  'tree', 'commits', 'commit', 'branches', 'tags', 'releases', 'compare',
  'pull', 'pulls', 'issues', 'discussions', 'actions', 'projects', 'wiki', 'packages',
  'security', 'pulse', 'graphs', 'network', 'activity', 'milestones', 'labels',
  'stargazers', 'watchers', 'forks', 'settings',
])

/** Whether path segments follow GitHub's grammar for a repository or one of its pages. */
export function isRepositoryPath(segments: string[]): boolean {
  return segments.length === 2 || (segments.length > 2 && REPOSITORY_SECTIONS.has(segments[2]))
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * Parse a GitHub URL into its components
 * Supports various formats:
 * - https://github.com/owner/repo
 * - https://github.com/owner/repo/tree/branch
 * - https://github.com/owner/repo/blob/branch/path#L10
 * - https://github.com/owner/repo/pull/123
 * - github.com/owner/repo
 * - owner/repo
 */
export function parseGitHubUrl(url: string): ParsedGitHubUrl | null {
  // Trim whitespace
  url = url.trim()
  
  // Handle short format: owner/repo
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) {
    const [owner, repo] = url.split('/')
    return { owner, repo }
  }
  
  // Handle full URLs
  try {
    // Add protocol if missing
    if (!url.startsWith('http')) {
      url = 'https://' + url
    }
    
    const parsed = new URL(url)
    
    // Must be github.com
    if (!parsed.hostname.includes('github.com')) {
      return null
    }
    
    const pathParts = parsed.pathname.split('/').filter(Boolean)
    
    if (pathParts.length < 2) {
      return null
    }
    
    const [owner, repo, section, ...rest] = pathParts
    
    const result: ParsedGitHubUrl = {
      owner,
      repo: repo.replace(/\.git$/, ''),
    }

    const isFile = FILE_SECTIONS.has(section)
    if (isFile || section === 'tree' || section === 'commits') {
      const segments = rest.map(decodeSegment)
      // GitHub also writes refs in full: /blob/refs/heads/main/README.md
      if (segments[0] === 'refs' && (segments[1] === 'heads' || segments[1] === 'tags')) segments.splice(0, 2)
      if (segments.length > 0) result.refSegments = segments
      if (isFile) result.isFile = true
    }

    const line = isFile ? /^#L(\d+)/.exec(parsed.hash) : null
    if (line) result.line = Number(line[1])

    if (section === 'commits' || section === 'commit') result.view = 'git-history'
    if (section === 'pull' || section === 'pulls') result.view = 'pr-review'
    if (section === 'pull' && /^[1-9]\d*$/.test(rest[0] ?? '')) result.pullNumber = Number(rest[0])
    
    return result
  } catch {
    return null
  }
}

/**
 * Validate if a string is a valid GitHub URL
 */
export function isValidGitHubUrl(url: string): boolean {
  return parseGitHubUrl(url) !== null
}

/** Build the GitHub link of a repository, or of one of its branches, tags or commits. */
export function buildRepoUrl(owner: string, repo: string, ref?: string): string {
  const base = `https://github.com/${owner}/${repo}`
  return ref ? `${base}/tree/${ref.split('/').map(encodeURIComponent).join('/')}` : base
}

/**
 * Build a GitHub API URL for a repository
 */
export function buildRepoApiUrl(owner: string, repo: string): string {
  return `https://api.github.com/repos/${owner}/${repo}`
}

/**
 * Build a GitHub API URL for repository contents
 */
export function buildContentsApiUrl(owner: string, repo: string, path: string = ''): string {
  const base = `https://api.github.com/repos/${owner}/${repo}/contents`
  return path ? `${base}/${path}` : base
}

/**
 * Build a GitHub API URL for the repository tree
 */
export function buildTreeApiUrl(owner: string, repo: string, sha: string = 'HEAD', recursive = true): string {
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(sha)}`
  return recursive ? `${base}?recursive=1` : base
}

/**
 * Get the raw content URL for a file
 */
export function buildRawContentUrl(owner: string, repo: string, branch: string, path: string): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/')
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`
}
