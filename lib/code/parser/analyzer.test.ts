import { describe, expect, it } from 'vitest'
import { batchIndexFiles, createEmptyIndex } from '../code-index'
import { scanStructuralIssues } from '../scanner/structural-scanner'
import { analyzeCodebase } from './analyzer'

const indexOf = (files: Record<string, string>) =>
  batchIndexFiles(createEmptyIndex(), Object.entries(files).map(([path, content]) => ({ path, content, language: 'typescript' })))
const analyze = (files: Record<string, string>) => analyzeCodebase(indexOf(files))

describe('import graph of TypeScript with .js imports', () => {
  it('connects the files', async () => {
    const { graph, topology } = await analyze({ 'src/a.ts': `import { b } from './b.js'`, 'src/b.ts': 'export const b = 1' })
    expect([...graph.reverseEdges.get('src/b.ts')!]).toEqual(['src/a.ts'])
    expect(topology.orphans).toEqual([])
  })

  it('does not report a cycle that a type-only import closes, but keeps the connection', async () => {
    const { graph } = await analyze({ 'src/a.ts': `import { b } from './b.js'`, 'src/b.ts': `import type { A } from './a.js'` })
    expect(graph.circular).toEqual([])
    expect([...graph.edges.get('src/b.ts')!]).toEqual(['src/a.ts'])
  })

  it('reports a cycle of real imports', async () => {
    const { graph } = await analyze({
      'src/a.ts': `import { b } from './b.js'`,
      'src/b.ts': `import type { A } from './a.js'\nimport { a } from './a.js'`,
    })
    expect(graph.circular).toEqual([['src/a.ts', 'src/b.ts']])
  })
})

it('reports an unused module, but not the pages that Next.js loads by name', async () => {
  const importLib = (name: string) => `import { lib } from '../lib.js'\nexport function ${name}() {}`
  // The 20 files with the most imports count as entry points, so these come after them.
  const entries = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [
    `src/entry${i}.ts`, `import { lib } from './lib.js'\nimport { b } from './b.js'`,
  ]))
  const index = indexOf({
    ...entries, 'src/lib.ts': 'export const lib = 1', 'src/b.ts': 'export const b = 1',
    'src/app/page.tsx': importLib('Page'), 'src/app/feed.xml/route.ts': `import '../../lib.js'\nexport function GET() {}`,
    'src/pages/about.tsx': importLib('About'), 'src/tools/page.ts': importLib('page'),
  })
  const issues = scanStructuralIssues(index, await analyzeCodebase(index))
  expect(issues.filter(issue => issue.ruleId === 'dead-module').map(issue => issue.file)).toEqual(['src/tools/page.ts'])
})
