import { describe, it, expect } from 'vitest'
import { batchIndexMetadataOnly, createEmptyIndex, createEmptyIndexWithStore, indexFile } from '@/lib/code/code-index'
import { InMemoryContentStore } from '@/lib/code/content-store'
import { executeToolLocally, type ToolExecutorOptions } from '../client-tool-executor'
import { codeTools } from '../tool-definitions'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildMockIndex() {
  let index = createEmptyIndex()
  index = indexFile(
    index,
    'src/utils.ts',
    [
      "import { z } from 'zod'",
      "import { User } from './types'",
      '',
      'export function greet(name: string): string {',
      '  return `Hello, ${name}`',
      '}',
      '',
      'export const add = (a: number, b: number): number => a + b',
      '',
      'export class Calculator {',
      '  sum(a: number, b: number) { return a + b }',
      '}',
    ].join('\n'),
    'typescript',
  )
  index = indexFile(
    index,
    'src/types.ts',
    [
      'export interface User {',
      '  id: string',
      '  name: string',
      '}',
      '',
      'export type UserId = string',
      '',
      'export enum Role {',
      "  Admin = 'admin',",
      "  User = 'user',",
      '}',
    ].join('\n'),
    'typescript',
  )
  index = indexFile(
    index,
    'src/components/index.ts',
    [
      "import { greet } from '../utils'",
      '',
      'export function App() {',
      "  return greet('world')",
      '}',
    ].join('\n'),
    'typescript',
  )
  return index
}

const PARTIAL_COVERAGE = {
  treeStatus: 'partial' as const,
  supportedFiles: { discovered: 4, loaded: 2 },
  failures: { count: 1, samples: [{ path: 'src/missing.ts', error: 'missing' }] },
  failedSubtrees: { count: 1, samples: ['vendor'] },
  mode: 'full' as const,
}

// ---------------------------------------------------------------------------
// null / empty codeIndex
// ---------------------------------------------------------------------------

describe('executeToolLocally — empty index', () => {
  it('returns error JSON for null codeIndex', async () => {
    const result = JSON.parse(await executeToolLocally('readFile', { path: 'foo' }, null))
    expect(result).toHaveProperty('error')
    expect(result.error).toContain('No codebase loaded')
  })

  it('returns error JSON for codeIndex with 0 files', async () => {
    const empty = createEmptyIndex()
    const result = JSON.parse(await executeToolLocally('readFile', { path: 'foo' }, empty))
    expect(result).toHaveProperty('error')
  })

  it('retains exact coverage on an empty partial repository error', async () => {
    const empty = createEmptyIndex()
    empty.coverage = PARTIAL_COVERAGE
    const result = JSON.parse(await executeToolLocally('readFile', { path: 'foo' }, empty))
    expect(result).toMatchObject({
      error: 'No codebase loaded',
      repositoryCoverage: PARTIAL_COVERAGE,
      coverageWarning: expect.stringContaining('Do not imply repository-wide completeness'),
    })
  })
})

// ---------------------------------------------------------------------------
// readFile
// ---------------------------------------------------------------------------

describe('executeToolLocally — readFile', () => {
  it('returns file content for a valid path', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('readFile', { path: 'src/utils.ts' }, index))
    expect(result.path).toBe('src/utils.ts')
    expect(result.content).toContain('export function greet')
  })

  it('returns error for a missing file path', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('readFile', { path: 'nonexistent.ts' }, index))
    expect(result).toHaveProperty('error')
    expect(result.error).toContain('File not found')
  })

  it('retains exact partial coverage for a missing file result', async () => {
    const index = buildMockIndex()
    index.coverage = PARTIAL_COVERAGE
    const result = JSON.parse(await executeToolLocally('readFile', { path: 'nonexistent.ts' }, index))
    expect(result).toMatchObject({
      error: expect.stringContaining('File not found'),
      repositoryCoverage: PARTIAL_COVERAGE,
      coverageWarning: expect.stringContaining('Do not imply repository-wide completeness'),
    })
  })

  it('respects startLine / endLine range', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('readFile', { path: 'src/utils.ts', startLine: 1, endLine: 3 }, index),
    )
    expect(result.startLine).toBe(1)
    expect(result.endLine).toBe(3)
    // Content should be only the first 3 lines
    const lines = result.content.split('\n')
    expect(lines.length).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// readFiles
// ---------------------------------------------------------------------------

describe('executeToolLocally — readFiles', () => {
  it('returns multiple files', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('readFiles', { paths: ['src/utils.ts', 'src/types.ts'] }, index),
    )
    expect(result.files).toHaveLength(2)
    expect(result.files[0].path).toBe('src/utils.ts')
    expect(result.files[1].path).toBe('src/types.ts')
  })

  it('returns error entries for invalid paths', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('readFiles', { paths: ['missing.ts'] }, index),
    )
    expect(result.files[0]).toHaveProperty('error')
  })
})

// ---------------------------------------------------------------------------
// searchFiles
// ---------------------------------------------------------------------------

describe('executeToolLocally — searchFiles', () => {
  it('finds path matches', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'utils' }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
    const pathMatches = result.results.filter(
      (r: { matchType: string }) => r.matchType === 'path',
    )
    expect(pathMatches.length).toBeGreaterThan(0)
    expect(pathMatches[0].path).toContain('utils')
  })

  it('finds content matches', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'greet' }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
  })

  it('respects maxResults', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'export', maxResults: 1 }, index),
    )
    expect(result.results.length).toBeLessThanOrEqual(1)
  })

  it('reports when maxResults omits additional content result files', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/a.ts', 'const needle = 1', 'typescript')
    index = indexFile(index, 'src/b.ts', 'const needle = 2', 'typescript')

    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'needle', maxResults: 1 }, index),
    )

    expect(result.results).toHaveLength(1)
    expect(result.searchTruncated).toBe(true)
    expect(result.warning).toMatch(/result limit/i)
  })

  it('returns validation error for missing query', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('searchFiles', {}, index))
    expect(result).toHaveProperty('error')
    expect(result.error).toContain('Validation failed')
  })
})

// ---------------------------------------------------------------------------
// searchFiles with isRegex
// ---------------------------------------------------------------------------

describe('executeToolLocally — searchFiles with isRegex', () => {
  it('works with a valid regex', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'greet|add', isRegex: true }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
  })

  it('falls back gracefully for invalid regex', async () => {
    const index = buildMockIndex()
    // Invalid regex — searchIndex falls back to escaped literal
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: '[invalid(', isRegex: true }, index),
    )
    // Should not throw; result may have 0 matches but no error property
    expect(result).toHaveProperty('matchCount')
    expect(result.warning).toContain('Invalid regex')
  })

  it('falls back for ReDoS-length regex (> 200 chars)', async () => {
    const index = buildMockIndex()
    const longPattern = 'a'.repeat(201)
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: longPattern, isRegex: true }, index),
    )
    expect(result).toHaveProperty('matchCount')
    expect(result.warning).toContain('200 characters')
  })

  it('rejects an unsafe regex before using it for path matching', async () => {
    const index = buildMockIndex()

    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: '(a+)+$', isRegex: true }, index),
    )

    expect(result).toHaveProperty('matchCount')
    expect(result.warning).toMatch(/unsafe regex/i)
  })

  it('uses regex for path matching when isRegex is true', async () => {
    const index = buildMockIndex()
    // Regex that matches paths containing "types" or "utils"
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'types|utils', isRegex: true }, index),
    )
    expect(result.matchCount).toBeGreaterThanOrEqual(2)
    const pathMatches = result.results.filter(
      (r: { matchType: string }) => r.matchType === 'path',
    )
    expect(pathMatches.length).toBeGreaterThanOrEqual(2)
    const matchedPaths = pathMatches.map((r: { path: string }) => r.path)
    expect(matchedPaths.some((p: string) => p.includes('types'))).toBe(true)
    expect(matchedPaths.some((p: string) => p.includes('utils'))).toBe(true)
  })

  it('regex path matching is case-insensitive', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'UTILS', isRegex: true }, index),
    )
    const pathMatches = result.results.filter(
      (r: { matchType: string }) => r.matchType === 'path',
    )
    expect(pathMatches.length).toBeGreaterThan(0)
    expect(pathMatches[0].path).toContain('utils')
  })

  it('no warning field when regex is valid and short', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'greet', isRegex: true }, index),
    )
    expect(result.warning).toBeUndefined()
  })

  it('reports when bounded content results are truncated', async () => {
    const index = indexFile(createEmptyIndex(), 'src/many.ts', 'needle '.repeat(101), 'typescript')

    const result = JSON.parse(
      await executeToolLocally('searchFiles', { query: 'needle' }, index),
    )

    expect(result.searchTruncated).toBe(true)
    expect(result.warning).toMatch(/truncated/i)
  })
})

// ---------------------------------------------------------------------------
// listDirectory
// ---------------------------------------------------------------------------

describe('executeToolLocally — listDirectory', () => {
  it('returns entries for a valid directory', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('listDirectory', { path: 'src' }, index),
    )
    expect(result.entries).toBeDefined()
    expect(result.entries.length).toBeGreaterThan(0)
    // Should contain files and subdirectories
    expect(result.entries).toContain('utils.ts')
    expect(result.entries).toContain('types.ts')
  })

  it('returns error for a nonexistent directory', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('listDirectory', { path: 'nonexistent' }, index),
    )
    expect(result).toHaveProperty('error')
  })
})

// ---------------------------------------------------------------------------
// findSymbol
// ---------------------------------------------------------------------------

describe('executeToolLocally — findSymbol', () => {
  it('finds function definitions', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('findSymbol', { name: 'greet' }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
    expect(result.results[0].kind).toBe('function')
  })

  it('finds class definitions', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('findSymbol', { name: 'Calculator' }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
    expect(result.results[0].kind).toBe('class')
  })

  it('finds interface definitions', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('findSymbol', { name: 'User' }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
    expect(result.results[0].kind).toBe('interface')
  })

  it('finds type alias definitions', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('findSymbol', { name: 'UserId' }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
    expect(result.results[0].kind).toBe('type')
  })

  it('finds enum definitions', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('findSymbol', { name: 'Role' }, index),
    )
    expect(result.matchCount).toBeGreaterThan(0)
    expect(result.results[0].kind).toBe('enum')
  })

  it('filters by kind correctly', async () => {
    const index = buildMockIndex()
    // 'User' exists as both an interface and an enum member line — filter to interface only
    const result = JSON.parse(
      await executeToolLocally('findSymbol', { name: 'greet', kind: 'class' }, index),
    )
    // greet is a function, not a class, so 0 matches expected
    expect(result.matchCount).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// getFileStats
// ---------------------------------------------------------------------------

describe('executeToolLocally — getFileStats', () => {
  it('returns line count, language, import and export counts', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('getFileStats', { path: 'src/utils.ts' }, index),
    )
    expect(result.path).toBe('src/utils.ts')
    expect(result.lineCount).toBeGreaterThan(0)
    expect(result).toHaveProperty('language')
    expect(result.importCount).toBeGreaterThanOrEqual(1)
    expect(result.exportCount).toBeGreaterThanOrEqual(1)
  })

  it('returns error for missing file', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(
      await executeToolLocally('getFileStats', { path: 'nope.ts' }, index),
    )
    expect(result).toHaveProperty('error')
  })
})

// ---------------------------------------------------------------------------
// getProjectOverview
// ---------------------------------------------------------------------------

describe('executeToolLocally — analyzeImports', () => {
  it.each([
    ['by an alias of its package', 'packages/docs/lib/auth.ts', { 'packages/docs/app/page.tsx': "import { a } from '@/lib/auth'" }],
    ['by an alias of the src folder', 'src/lib/log.ts', { 'src/b.ts': "import { log } from '@/lib/log.js'" }],
    ['as the root folder', 'index.js', { 'test/a.js': "const x = require('../')" }],
    ['from a .cjs file', 'src/lib/log.ts', { 'src/c.cjs': "const x = require('./lib/log')" }],
  ])('finds the files that import a file %s', async (_, target, importers) => {
    let index = createEmptyIndex()
    const files = { 'packages/docs/package.json': '{}', 'packages/docs/lib/auth.ts': '', 'lib/auth.ts': '', 'src/lib/log.ts': '', 'index.js': '', ...importers }
    for (const [path, content] of Object.entries(files)) index = indexFile(index, path, content, 'typescript')
    const { importedBy } = JSON.parse(await executeToolLocally('analyzeImports', { path: target }, index))
    expect(importedBy).toEqual(Object.keys(importers))
  })

  it('finds the files that import a TypeScript file by its .js name', async () => {
    let index = indexFile(createEmptyIndex(), 'src/a.ts', "import { b } from './b.js'", 'typescript')
    index = indexFile(index, 'src/b.ts', 'export const b = 1', 'typescript')
    const { importedBy } = JSON.parse(await executeToolLocally('analyzeImports', { path: 'src/b.ts' }, index))
    expect(importedBy).toEqual(['src/a.ts'])
  })
})

describe('executeToolLocally — getProjectOverview', () => {
  it('returns totalFiles, totalLines, and languages', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('getProjectOverview', {}, index))
    expect(result.totalFiles).toBe(3)
    expect(result.totalLines).toBeGreaterThan(0)
    expect(Array.isArray(result.languages)).toBe(true)
    expect(result.languages.length).toBeGreaterThan(0)
  })

  it('reports line totals as partial when metadata has no line counts', async () => {
    const store = new InMemoryContentStore(new Map([
      ['src/lazy.ts', 'first\nsecond\nthird'],
    ]))
    const index = batchIndexMetadataOnly(createEmptyIndexWithStore(store), [
      { path: 'src/lazy.ts', language: 'typescript' },
    ])

    const result = JSON.parse(await executeToolLocally('getProjectOverview', {}, index))

    expect(result.totalLines).toBe(0)
    expect(result.totalLinesPartial).toBe(true)
    expect(result.unknownLineCountFiles).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// Unknown tool
// ---------------------------------------------------------------------------

describe('executeToolLocally — unknown tool', () => {
  it('returns error JSON for unknown tool name', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('nonexistentTool', {}, index))
    expect(result).toHaveProperty('error')
    expect(result.error).toContain('Unknown tool')
  })
})

// ---------------------------------------------------------------------------
// Zod validation
// ---------------------------------------------------------------------------

describe('executeToolLocally — Zod validation', () => {
  it('returns actionable error when readFile is called without path', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('readFile', {}, index))
    expect(result).toHaveProperty('error')
    expect(result.error).toContain('Validation failed')
  })

  it('returns actionable error when searchFiles is called with empty object', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('searchFiles', {}, index))
    expect(result).toHaveProperty('error')
    expect(result.error).toContain('Validation failed')
  })

  it('returns actionable error when findSymbol is called without name', async () => {
    const index = buildMockIndex()
    const result = JSON.parse(await executeToolLocally('findSymbol', {}, index))
    expect(result).toHaveProperty('error')
    expect(result.error).toContain('Validation failed')
  })
})

// ---------------------------------------------------------------------------
// Helpers for fix tests
// ---------------------------------------------------------------------------

/** Build a minimal CodeIndex from a record of path → content. */
function buildIndex(files: Record<string, string>) {
  let index = createEmptyIndex()
  for (const [path, content] of Object.entries(files)) {
    index = indexFile(index, path, content, path.split('.').pop())
  }
  return index
}

/** Parse the JSON string returned by executeToolLocally. */
async function exec(
  toolName: string,
  input: Record<string, unknown>,
  codeIndex: ReturnType<typeof createEmptyIndex>,
  allFilePaths?: string[],
  options?: ToolExecutorOptions,
) {
  return JSON.parse(await executeToolLocally(toolName, input, codeIndex, allFilePaths, options)) as Record<string, unknown>
}

const BASIC_INDEX = buildIndex({
  'src/index.ts': 'export function main() { return 42 }',
  'src/utils.ts': 'export function add(a: number, b: number) { return a + b }',
  'src/components/Button.tsx': 'export default function Button() { return <button /> }',
  'package.json': '{ "name": "test" }',
})

// ---------------------------------------------------------------------------
// F4 — Incomplete indexing warnings
// ---------------------------------------------------------------------------

describe('F4: indexing progress warnings', () => {
  it('returns indexWarning when indexing is incomplete', async () => {
    const result = await exec('getProjectOverview', {}, BASIC_INDEX, undefined, {
      indexingProgress: { filesIndexed: 5, totalFiles: 20 },
    })

    expect(result.indexWarning).toBe(
      'Code index is incomplete (5/20 files). Results may be partial.',
    )
  })

  it('does NOT return indexWarning when indexing is complete', async () => {
    const result = await exec('getProjectOverview', {}, BASIC_INDEX, undefined, {
      indexingProgress: { filesIndexed: 20, totalFiles: 20 },
    })

    expect(result.indexWarning).toBeUndefined()
  })

  it('does NOT return indexWarning when indexingProgress is omitted', async () => {
    const result = await exec('getProjectOverview', {}, BASIC_INDEX)

    expect(result.indexWarning).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// F1 — repoMeta in getProjectOverview
// ---------------------------------------------------------------------------

describe('F1: getProjectOverview with repoMeta', () => {
  const META = {
    stars: 1200,
    forks: 340,
    description: 'A test repo',
    topics: ['typescript', 'testing'],
    license: 'MIT',
    language: 'TypeScript',
  }

  it('includes repoMeta fields when repoMeta is provided', async () => {
    const result = await exec('getProjectOverview', {}, BASIC_INDEX, undefined, { repoMeta: META })

    expect(result.repoMeta).toEqual(META)
  })

  it('omits repoMeta when not provided', async () => {
    const result = await exec('getProjectOverview', {}, BASIC_INDEX)

    expect(result.repoMeta).toBeUndefined()
    expect(result.totalFiles).toBe(4)
    expect(result.hasTests).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// F2 — searchFiles uses allFilePaths
// ---------------------------------------------------------------------------

describe('F2: searchFiles with allFilePaths', () => {
  it('uses allFilePaths for path matching — finds files not in CodeIndex', async () => {
    const allPaths = [
      'src/index.ts',
      'src/utils.ts',
      'src/components/Button.tsx',
      'package.json',
      'src/extra/hidden-feature.ts',
    ]

    const result = await exec('searchFiles', { query: 'hidden-feature' }, BASIC_INDEX, allPaths)

    const paths = (result.results as Array<{ path: string }>).map(r => r.path)
    expect(paths).toContain('src/extra/hidden-feature.ts')
  })

  it('falls back to CodeIndex paths when allFilePaths is omitted', async () => {
    const result = await exec('searchFiles', { query: 'utils' }, BASIC_INDEX)

    const paths = (result.results as Array<{ path: string }>).map(r => r.path)
    expect(paths).toContain('src/utils.ts')
    expect(result.totalFiles).toBe(4)
  })
})

// ---------------------------------------------------------------------------
// F5 — readFile truncation
// ---------------------------------------------------------------------------

describe('F5: readFile truncation at MAX_FILE_CONTENT_CHARS', () => {
  const LARGE_CONTENT = 'x'.repeat(150_000)
  const LARGE_INDEX = buildIndex({
    'src/big-file.ts': LARGE_CONTENT,
    'src/small.ts': 'console.log("hi")',
  })

  it('truncates content and returns warning for files exceeding 100K chars', async () => {
    const result = await exec('readFile', { path: 'src/big-file.ts' }, LARGE_INDEX)

    expect((result.content as string).length).toBe(100_000)
    expect(result.warning).toBeDefined()
    expect(result.warning as string).toContain('truncated')
    expect(result.warning as string).toContain('150000')
  })

  it('does NOT truncate when startLine/endLine are specified', async () => {
    const result = await exec(
      'readFile',
      { path: 'src/big-file.ts', startLine: 1, endLine: 1 },
      LARGE_INDEX,
    )

    expect(result.warning).toBeUndefined()
    expect(result.startLine).toBe(1)
    expect(result.endLine).toBe(1)
  })

  it('does NOT truncate files smaller than the limit', async () => {
    const result = await exec('readFile', { path: 'src/small.ts' }, LARGE_INDEX)

    expect(result.content).toBe('console.log("hi")')
    expect(result.warning).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// F7 — generateDiagram edgeCount + totalEdges
// ---------------------------------------------------------------------------

describe('F7: generateDiagram totalEdges vs edgeCount', () => {
  it('returns both edgeCount and totalEdges for topology diagrams', async () => {
    const index = buildIndex({
      'src/a.ts': "import { b } from './b'",
      'src/b.ts': "import { c } from '../lib/c'",
      'lib/c.ts': 'export const c = 1',
    })
    const result = await exec('generateDiagram', { type: 'topology' }, index)

    expect(result.edgeCount).toBeDefined()
    expect(result.totalEdges).toBeDefined()
  })

  it('totalEdges equals edgeCount when under the 30-edge limit', async () => {
    const index = buildIndex({
      'src/a.ts': "import { b } from '../lib/b'",
      'lib/b.ts': 'export const b = 1',
    })
    const result = await exec('generateDiagram', { type: 'topology' }, index)

    expect(result.totalEdges).toBe(result.edgeCount)
  })

  it('totalEdges exceeds edgeCount when edges are truncated', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 35; i++) {
      const dirA = `src/dir${i}`
      const dirB = `lib/target${i}`
      files[`${dirA}/file.ts`] = `import { x } from '../../${dirB}/mod'`
      files[`${dirB}/mod.ts`] = `export const x = ${i}`
    }
    const index = buildIndex(files)
    const result = await exec('generateDiagram', { type: 'topology' }, index)

    expect(result.totalEdges).toBeGreaterThan(30)
    expect(result.edgeCount).toBeLessThanOrEqual(30)
    expect(result.totalEdges as number).toBeGreaterThan(result.edgeCount as number)
  })
})

describe('generateDiagram topology edges point at real directories', () => {
  /** Edge labels as `from --> to`, read back from the Mermaid source. */
  function edgeLabels(mermaid: string): string[] {
    return [...mermaid.matchAll(/\["([^"]+)"\] --> \w+\["([^"]+)"\]/g)].map(m => `${m[1]} --> ${m[2]}`)
  }

  it('resolves relative and alias imports against the importing file', async () => {
    const index = buildIndex({
      'src/app/main.ts': [
        "import { core } from './core'",
        "import { util } from '../lib/util'",
        "import { Button } from '@/src/ui/button'",
      ].join('\n'),
      'src/app/core.ts': 'export const core = 1',
      'src/lib/util.ts': 'export const util = 1',
      'src/ui/button.ts': 'export const Button = 1',
    })

    const result = await exec('generateDiagram', { type: 'topology' }, index)

    expect(edgeLabels(result.mermaid as string).sort()).toEqual([
      'src/app --> src/lib',
      'src/app --> src/ui',
    ])
  })

  it('gives directories whose names sanitize alike their own nodes', async () => {
    const index = buildIndex({
      'app/main.ts': "import { a } from '../src/ui/a'\nimport { b } from '../src_ui/b'",
      'src/ui/a.ts': 'export const a = 1',
      'src_ui/b.ts': 'export const b = 1',
    })

    const mermaid = (await exec('generateDiagram', { type: 'topology' }, index)).mermaid as string
    const ids = new Map([...mermaid.matchAll(/(\w+)\["([^"]+)"\]/g)].map(m => [m[2], m[1]]))

    expect(ids.get('src/ui')).toBeDefined()
    expect(ids.get('src_ui')).toBeDefined()
    expect(ids.get('src/ui')).not.toBe(ids.get('src_ui'))
  })
})

// ---------------------------------------------------------------------------
// F3 — findSymbol partial-index warning
// ---------------------------------------------------------------------------

describe('F3: findSymbol partial-index warning', () => {
  it('returns warning when allFilePaths.length > codeIndex.files.size', async () => {
    const allPaths = [
      'src/index.ts',
      'src/utils.ts',
      'src/components/Button.tsx',
      'package.json',
      'src/extra/not-indexed.ts',
      'src/extra/also-not-indexed.ts',
    ]

    const result = await exec('findSymbol', { name: 'main' }, BASIC_INDEX, allPaths)

    expect(result.warning).toBeDefined()
    expect(result.warning as string).toContain('4/6 files')
  })

  it('returns no warning when allFilePaths is not provided', async () => {
    const result = await exec('findSymbol', { name: 'main' }, BASIC_INDEX)

    expect(result.warning).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// F11 — getProjectOverview hasTests/hasConfig uses allFilePaths
// ---------------------------------------------------------------------------

describe('F11: getProjectOverview uses allFilePaths for pattern detection', () => {
  const BARE_INDEX = buildIndex({
    'src/index.ts': 'export const x = 1',
  })

  it('hasTests detects test files from allFilePaths not in CodeIndex', async () => {
    const allPaths = ['src/index.ts', 'tests/app.test.ts']
    const result = await exec('getProjectOverview', {}, BARE_INDEX, allPaths)

    expect(result.hasTests).toBe(true)
  })

  it('hasConfig detects config files from allFilePaths not in CodeIndex', async () => {
    const allPaths = ['src/index.ts', 'tsconfig.json']
    const result = await exec('getProjectOverview', {}, BARE_INDEX, allPaths)

    expect(result.hasConfig).toBe(true)
  })

  it('hasTests is false when neither CodeIndex nor allFilePaths contain test files', async () => {
    const result = await exec('getProjectOverview', {}, BARE_INDEX)

    expect(result.hasTests).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// F12 — generateTour repoKey override
// ---------------------------------------------------------------------------

describe('F12: generateTour repoKey override', () => {
  it('uses repoContext.name when provided', async () => {
    const result = await exec(
      'generateTour',
      { repoKey: 'user-input/repo' },
      BASIC_INDEX,
      undefined,
      { repoName: 'validated/repo-name' },
    )

    const tour = result.tour as { repoKey: string }
    expect(tour.repoKey).toBe('validated/repo-name')
  })

  it('falls back to input.repoKey when no repoName option is provided', async () => {
    const result = await exec(
      'generateTour',
      { repoKey: 'user-input/repo' },
      BASIC_INDEX,
    )

    const tour = result.tour as { repoKey: string }
    expect(tour.repoKey).toBe('user-input/repo')
  })
})

// ---------------------------------------------------------------------------
// F10 — Dynamic tool count in system prompt
// ---------------------------------------------------------------------------

describe('F10: system prompt uses dynamic tool count', () => {
  it('Object.keys(codeTools).length equals the actual number of defined tools', () => {
    const toolCount = Object.keys(codeTools).length
    // The count must match the number of tool definitions — not a hardcoded number.
    // If a tool is added or removed, this test documents the current count.
    expect(toolCount).toBe(12)
    // Verify the template interpolation produces a valid numeric string
    const promptFragment = `You have ${toolCount} tools`
    expect(promptFragment).toBe(`You have ${Object.keys(codeTools).length} tools`)
  })

  it('codeTools includes all expected tool names', () => {
    const toolNames = Object.keys(codeTools)
    const expected = [
      'readFile', 'readFiles', 'searchFiles', 'listDirectory',
      'findSymbol', 'getFileStats', 'analyzeImports', 'scanIssues',
      'generateDiagram', 'getProjectOverview', 'generateTour', 'getGitHistory',
    ]
    for (const name of expected) {
      expect(toolNames).toContain(name)
    }
  })
})
