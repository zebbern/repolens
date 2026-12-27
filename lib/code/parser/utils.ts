// Parser utilities — language detection and path resolution helpers.

import type { FileAnalysis } from './types'

// ---------------------------------------------------------------------------
// Language detection
// ---------------------------------------------------------------------------

export const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.py': 'python', '.pyw': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.php': 'php',
  '.rb': 'ruby',
  '.java': 'java',
  '.kt': 'kotlin', '.kts': 'kotlin',
  '.cs': 'csharp',
  '.swift': 'swift',
  '.dart': 'dart',
  '.vue': 'typescript', '.svelte': 'typescript',
}

export function detectLang(path: string): string {
  const ext = path.slice(path.lastIndexOf('.'))
  return EXT_TO_LANG[ext] || 'unknown'
}

export function detectPrimaryLanguage(files: Map<string, FileAnalysis>): string {
  const counts = new Map<string, number>()
  for (const f of files.values()) {
    counts.set(f.language, (counts.get(f.language) || 0) + 1)
  }
  let best = 'unknown'
  let max = 0
  for (const [lang, n] of counts) {
    if (lang !== 'unknown' && n > max) { best = lang; max = n }
  }
  return best
}

// ---------------------------------------------------------------------------
// Path resolution
// ---------------------------------------------------------------------------

export const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.py', '.go', '.rs', '.php']

export function normalizePath(p: string): string {
  const parts: string[] = []
  for (const seg of p.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.' && seg !== '') parts.push(seg)
  }
  return parts.join('/')
}

/** TypeScript can import a source file by the name of its compiled file: `./a.js` for `a.ts`. */
const SOURCE_EXTENSIONS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
}

/** The TypeScript files that a path to a compiled file can stand for. */
export function typeScriptSources(path: string): string[] {
  const dot = path.lastIndexOf('.')
  return (SOURCE_EXTENSIONS[path.slice(dot)] ?? []).map(ext => path.slice(0, dot) + ext)
}

/** Find the file for a path from the root of the repository, which can leave out the extension or `/index`. */
function findModule(path: string, indexedPaths: Set<string>): string | null {
  if (indexedPaths.has(path)) return path
  const source = typeScriptSources(path).find(candidate => indexedPaths.has(candidate))
  if (source) return source
  for (const base of [path, path ? `${path}/index` : 'index']) {
    for (const ext of CODE_EXTENSIONS) {
      if (indexedPaths.has(base + ext)) return base + ext
    }
  }
  return null
}

export function resolveRelativeImport(source: string, importerPath: string, indexedPaths: Set<string>): string | null {
  const dir = importerPath.includes('/') ? importerPath.slice(0, importerPath.lastIndexOf('/')) : ''
  const raw = normalizePath(dir ? `${dir}/${source}` : source)
  const found = findModule(raw, indexedPaths)
  if (found) return found
  // Python: foo.bar -> foo/bar.py or foo/bar/__init__.py
  const asPy = raw.replace(/\./g, '/')
  if (asPy !== raw) {
    if (indexedPaths.has(asPy + '.py')) return asPy + '.py'
    if (indexedPaths.has(asPy + '/__init__.py')) return asPy + '/__init__.py'
  }
  return null
}

/** The closest folder above a file that has a `package.json`, or the root of the repository. */
function packageFolder(path: string, indexedPaths: Set<string>): string {
  let folder = path
  while (folder.includes('/')) {
    folder = folder.slice(0, folder.lastIndexOf('/'))
    if (indexedPaths.has(`${folder}/package.json`)) return folder
  }
  return ''
}

/** Resolve `@/lib/auth` in the package of the importing file, then from the root of the repository. */
export function resolveAliasImport(source: string, indexedPaths: Set<string>, importerPath = ''): string | null {
  const match = source.match(/^[@~#]\/(.+)$/)
  if (!match) return null
  for (const root of new Set([packageFolder(importerPath, indexedPaths), ''])) {
    for (const base of ['', 'src/', 'app/']) {
      const found = findModule(normalizePath(`${root}/${base}${match[1]}`), indexedPaths)
      if (found) return found
    }
  }
  return null
}
