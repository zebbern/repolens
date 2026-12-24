import { describe, expect, it } from 'vitest'
import { gradedFileFilter } from './graded-files'

function isGraded(path: string, otherPaths: string[] = []): boolean {
  const paths = ['package.json', 'src/app.ts', ...otherPaths, path]
  return gradedFileFilter(paths, paths)(path)
}

describe('gradedFileFilter', () => {
  it.each([
    'test/hooks.ts', 'tests/test_basic.py', 'src/test/java/com/acme/AppTest.java',
    'app/tests/test_views.py', 'src/run.test.ts', 'src/deep/__tests__/run.ts', '__mocks__/api.ts', 'test/app/page.tsx',
    'pkg/run_test.go', 'conftest.py', 'test-d/api.ts', 'e2e/login.ts', 'spec/models/user_spec.rb', 'docs/guide.ts',
    'examples/app.js', 'README.md', 'src/notes.md',
  ])('leaves out %s', (path) => {
    expect(isGraded(path)).toBe(false)
  })

  it.each([
    'src/main/java/com/example/demo/App.java', 'src/main/java/com/acme/test/App.java', 'src/main/java/com/test/App.java',
    'demo/src/main/java/com/example/demo/App.java', 'samples/handler.go', 'playground/server.ts',
    'app/api/docs/generate/route.ts', 'app/api/test/route.ts', 'app/test/actions.ts', 'pages/test/index.tsx',
    'routes/test/run.js', 'app/controllers/test/run_controller.rb', 'apps/docs/src/server.ts', 'src/spec/parser.ts',
    'src/tests/tests.service.ts', 'src/test/run.ts', 'lib/docs/prompt.ts', 'src/latest/index.ts', 'contest/app.ts', 'src/test.ts', 'package.json',
    '.github/workflows/ci.yml',
  ])('covers %s', (path) => {
    expect(isGraded(path)).toBe(true)
  })

  it('covers a Django app that is called docs', () => {
    expect(isGraded('docs/views.py', ['manage.py'])).toBe(true)
    expect(isGraded('docs/conf.py')).toBe(false)
  })

  it('leaves out the tests and examples of a package inside the repository', () => {
    expect(isGraded('packages/a/tests/run.ts', ['packages/a/package.json'])).toBe(false)
    expect(isGraded('packages/a/tests/run.ts')).toBe(true)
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

  it('leaves out the tests of a module inside the repository', () => {
    expect(isGraded('core/src/test/java/AppTest.java', ['core/build.gradle'])).toBe(false)
  })

  it('covers a partial scan that has only test files', () => {
    expect(gradedFileFilter(['src/app.ts', 'test/run.ts'], ['test/run.ts'])('test/run.ts')).toBe(true)
  })
})
