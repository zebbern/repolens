import { describe, expect, it } from 'vitest'
import { gradedFileFilter } from './graded-files'

function isGraded(path: string, otherPaths: string[] = []): boolean {
  const paths = ['package.json', 'src/app.ts', ...otherPaths, path]
  return gradedFileFilter(paths, paths)(path)
}

describe('gradedFileFilter', () => {
  it.each([
    'test/hooks.ts', 'tests/test_basic.py', 'src/test/java/AppTest.java', 'app/tests/views.py', 'src/run.test.ts',
    '__mocks__/api.ts', 'test/app/page.tsx', 'pkg/run_test.go', 'conftest.py', 'test-d/api.ts', 'e2e/login.ts',
    'spec/user_spec.rb', 'docs/guide.ts', 'examples/app.js', 'README.md', 'src/notes.md',
  ])('leaves out %s', (path) => {
    expect(isGraded(path)).toBe(false)
  })

  it.each([
    'src/main/java/com/example/demo/App.java', 'app/api/docs/generate/route.ts', 'app/api/test/route.ts',
    'pages/api/test/run.ts', 'apps/docs/src/server.ts', 'src/spec/parser.ts', 'lib/docs/prompt.ts',
    'src/latest/index.ts', 'contest/app.ts', 'src/test.ts', 'package.json', '.github/workflows/ci.yml',
  ])('covers %s', (path) => {
    expect(isGraded(path)).toBe(true)
  })

  it('leaves out the examples of a package inside the repository', () => {
    expect(isGraded('packages/a/examples/app.js', ['packages/a/package.json'])).toBe(false)
    expect(isGraded('packages/a/examples/app.js')).toBe(true)
  })

  it.each([
    [['examples/run.ts']],
    [['examples/run.ts', 'README.md', 'package.json']],
    [['examples/run.ts', 'eslint.config.js', '.eslintrc.js']],
    [['examples/run.ts', 'dist/index.js']],
  ])('covers everything when the scan has no product code: %j', (paths) => {
    expect(gradedFileFilter(paths, paths)('examples/run.ts')).toBe(true)
  })

  it.each(['src/App.vue', 'src/App.svelte', 'lib/main.dart'])('takes %s for product code', (path) => {
    const paths = [path, 'tests/run.ts']
    expect(gradedFileFilter(paths, paths)('tests/run.ts')).toBe(false)
  })

  it('covers a partial scan that has only test files', () => {
    expect(gradedFileFilter(['src/app.ts', 'test/run.ts'], ['test/run.ts'])('test/run.ts')).toBe(true)
  })
})
