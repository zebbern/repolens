// Workspaces — finds the packages of a monorepo whose dependencies the lockfile at its root covers.

import { resolveFileContents, type CodeIndex } from '../code-index'

export const LOCKFILE_NAMES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']

/** Match one path segment against a pattern with `*`, in time proportional to both lengths. */
function matchesSegment(pattern: string, segment: string): boolean {
  let p = 0
  let s = 0
  let star = -1
  let retry = 0
  while (s < segment.length) {
    if (pattern[p] === '*') {
      star = p++
      retry = s
    } else if (pattern[p] === segment[s]) {
      p++
      s++
    } else if (star >= 0) {
      p = star + 1
      s = ++retry
    } else return false
  }
  while (pattern[p] === '*') p++
  return p === pattern.length
}

/**
 * Match a folder against a workspace pattern, where `**` stands for any number of folders.
 * The patterns come from the scanned repository, so this must not backtrack as a regular expression would.
 */
function matchesFolder(pattern: string, folder: string): boolean {
  const segments = folder.split('/')
  // reachable[i]: the pattern so far can match the first i segments.
  let reachable = [true, ...segments.map(() => false)]
  for (const part of pattern.split('/').filter(part => part && part !== '.')) {
    const next = reachable.map(() => false)
    for (let i = 0; i <= segments.length; i++) {
      if (part === '**') next[i] = reachable[i] || (i > 0 && next[i - 1])
      else next[i] = i > 0 && reachable[i - 1] && matchesSegment(part, segments[i - 1])
    }
    reachable = next
  }
  return reachable[segments.length]
}

/** The patterns in `packages:` of pnpm-workspace.yaml, written as a list. */
function pnpmPatterns(yaml: string): string[] {
  const patterns: string[] = []
  let inPackages = false
  for (const line of yaml.split('\n')) {
    const entry = line.trim()
    if (!entry || entry.startsWith('#')) continue
    if (entry.startsWith('- ')) {
      if (inPackages) patterns.push(entry.slice(2).split(' #')[0].trim().replace(/^["']|["']$/g, ''))
    } else inPackages = /^packages\s*:$/.test(line.split(' #')[0].trimEnd())
  }
  return patterns
}

function packageJsonPatterns(json: string): string[] {
  try {
    const { workspaces } = JSON.parse(json) as { workspaces?: unknown }
    const patterns = Array.isArray(workspaces) ? workspaces : (workspaces as { packages?: unknown } | undefined)?.packages
    return Array.isArray(patterns) ? patterns.filter(pattern => typeof pattern === 'string') : []
  } catch {
    return []
  }
}

/** Paths of the package.json files that belong to a workspace with a lockfile at its root. */
export async function findLockedWorkspacePackages(codeIndex: CodeIndex, signal?: AbortSignal): Promise<Set<string>> {
  const packageFolders = Array.from(codeIndex.files.keys())
    .filter(path => path.endsWith('/package.json'))
    .map(path => path.slice(0, -'package.json'.length))
  const roots = ['', ...packageFolders].filter(root =>
    LOCKFILE_NAMES.some(name => codeIndex.files.has(root + name))
    && packageFolders.some(folder => folder !== root && folder.startsWith(root)))
  const covered = new Set<string>()
  if (roots.length === 0) return covered

  const configPaths = roots
    .flatMap(root => [`${root}package.json`, `${root}pnpm-workspace.yaml`])
    .filter(path => codeIndex.files.has(path))
  const { contents } = await resolveFileContents(codeIndex, configPaths, { signal })
  for (const root of roots) {
    const patterns = [
      ...packageJsonPatterns(contents.get(`${root}package.json`) ?? ''),
      ...pnpmPatterns(contents.get(`${root}pnpm-workspace.yaml`) ?? ''),
    ]
    const included = patterns.filter(pattern => !pattern.startsWith('!'))
    const excluded = patterns.filter(pattern => pattern.startsWith('!')).map(pattern => pattern.slice(1))
    if (included.length === 0) continue
    for (const packageFolder of packageFolders) {
      if (packageFolder === root || !packageFolder.startsWith(root)) continue
      const folder = packageFolder.slice(root.length, -1)
      const matches = (pattern: string) => matchesFolder(pattern, folder)
      if (included.some(matches) && !excluded.some(matches)) covered.add(`${packageFolder}package.json`)
    }
  }
  return covered
}
