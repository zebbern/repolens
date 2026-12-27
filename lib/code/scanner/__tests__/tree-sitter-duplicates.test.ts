// A pattern rule and a tree-sitter rule can find the same problem. It must count once.

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/parsers/tree-sitter', () => import('./tree-sitter-mock'))

import { createEmptyIndex, indexFile } from '../../code-index'
import { TREE_SITTER_RULES } from '../rules-tree-sitter'
import { queryTree } from './tree-sitter-mock'
import { scan } from './scan-test-helpers'

/** Let tree-sitter rules match the given lines, as the real parser does for the code in each test. */
function treeSitterFinds(found: Array<{ ruleId: string; line: number; text?: string; parent?: unknown }>) {
  queryTree.mockImplementation(async (_tree: unknown, _language: string, query: string) => {
    const rule = TREE_SITTER_RULES.find(candidate => candidate.query === query)!
    return found.filter(({ ruleId }) => ruleId === rule.id).map(({ line, text = '', parent }) => ({
      pattern: 0,
      captures: { [rule.captureName!]: [{ text, parent, startPosition: { row: line - 1, column: 0 }, namedChildren: [] }] },
    }))
  })
}

async function scanPython(code: string) {
  const result = await scan(indexFile(createEmptyIndex(), 'src/app.py', code, 'python'), null)
  return { ...result, on: (line: number) => result.issues.filter(issue => issue.line === line).map(issue => issue.ruleId).sort() }
}

describe('problems that two scan engines find', () => {
  beforeEach(() => { queryTree.mockReset().mockResolvedValue([]) })

  it('counts exec() once, and scores it once', async () => {
    treeSitterFinds([{ ruleId: 'ts-eval-py', line: 1 }])
    const result = await scanPython('exec(code)')
    expect(result.on(1)).toEqual(['python-exec'])
    expect(result.summary.critical).toBe(1)
    expect(result.healthScore).toBe(35)
  })

  it.each([
    ['ts-hardcoded-secret-py', 'password = "hunter2abcX9"', 'hardcoded-password'],
    ['ts-unsafe-deserialize-py', 'data = pickle.loads(body)', 'python-pickle'],
    ['ts-bare-except-py', '    except:', 'python-bare-except'],
    ['ts-todo-comment', '# TODO: finish', 'todo-fixme'],
  ])('counts a %s finding once', async (ruleId, code, kept) => {
    treeSitterFinds([{ ruleId, line: 1, text: code }])
    const found = (await scanPython(code)).on(1)
    expect(found).toContain(kept)
    expect(found).not.toContain(ruleId)
  })

  it.each([
    ['ts-empty-catch-go', 'src/a.go', 'n, _ := strconv.Atoi(s)', 'go-error-discard'],
    ['ts-empty-catch-java', 'src/A.java', 'try { g(); } catch (Exception e) {}', 'empty-catch'],
  ])('counts a %s finding once', async (ruleId, path, code, kept) => {
    treeSitterFinds([{ ruleId, line: 1 }])
    const { issues } = await scan(indexFile(createEmptyIndex(), path, code, path.endsWith('.go') ? 'go' : 'java'), null)
    const found = issues.map(issue => issue.ruleId)
    expect(found).toContain(kept)
    expect(found).not.toContain(ruleId)
  })

  it('keeps the higher confidence, so that the finding is not hidden', async () => {
    treeSitterFinds([{ ruleId: 'ts-todo-comment', line: 1, text: '# TODO: finish' }])
    const { issues } = await scanPython('# TODO: finish')
    expect(issues.find(issue => issue.ruleId === 'todo-fixme')?.confidence).toBe('high')
  })

  it('keeps a finding on a line that no pattern rule reports', async () => {
    treeSitterFinds([{ ruleId: 'ts-eval-py', line: 2 }])
    const result = await scanPython('exec(code)\nrun = compile(code, name, mode)')
    expect(result.on(1)).toEqual(['python-exec'])
    expect(result.on(2)).toEqual(['ts-eval-py'])
  })

  it('keeps two different problems on one line', async () => {
    treeSitterFinds([{ ruleId: 'ts-command-injection-py', line: 1 }])
    expect((await scanPython('exec(subprocess.run(command))')).on(1)).toEqual(['python-exec', 'ts-command-injection-py'])
  })

  it('keeps a critical finding beside a less serious one for the same weakness', async () => {
    treeSitterFinds([{ ruleId: 'ts-unsafe-deserialize-py', line: 1 }])
    expect((await scanPython('x = marshal.loads(yaml.loads(body))')).on(1)).toContain('ts-unsafe-deserialize-py')
  })

  it('counts compile() inside exec() as part of it', async () => {
    const call = (name: string) => ({ type: 'call', childForFieldName: () => ({ text: name }) })
    const inside = (name: string) => ({ type: 'call', parent: { type: 'argument_list', parent: call(name) } })
    treeSitterFinds([
      { ruleId: 'ts-eval-py', line: 1, text: 'exec' },
      { ruleId: 'ts-eval-py', line: 2, text: 'compile', parent: inside('exec') },
      { ruleId: 'ts-eval-py', line: 4, text: 'compile', parent: inside('store') },
    ])
    const result = await scanPython('exec(\n    compile(code, name, "exec")\n)\nstore(compile(code, name, "exec"))')
    expect([1, 2, 4].map(result.on)).toEqual([['python-exec'], [], ['ts-eval-py']])
  })
})
