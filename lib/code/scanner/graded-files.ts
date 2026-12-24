// Graded files — chooses which files count towards the grades

import { LANG_EXTENSIONS, SKIP_VENDORED } from './constants'
import type { ScanResults } from './types'

const TEST_FILE = /\.(?:test|spec)\.|(?:^|\/)(?:tests?|__tests__|__mocks__)\/|(?:^|\/)(?:test_[^/]*|conftest)\.py$|_test\.(?:go|rs|py)$/i
const DOCUMENT_FILE = /\.(?:mdx?|rst)$/i

/** Folders that hold product code when they are deeper in the source, such as `app/api/docs/` or `com/example/demo/`. */
const SUPPORT_FOLDER = /^(?:docs?|documentation|examples?|samples?|demos?|playground|fixtures?|spec|e2e|test-d|cypress)$/i

/** A web route is product code even in a folder called `test`, such as `app/api/test/route.ts`. */
const WEB_ROUTE = /^(?:.*\/)?(?:app\/(?:.*\/)?(?:route|page|layout)\.[jt]sx?$|pages\/api\/)/i
const TOP_LEVEL_TEST_FOLDER = /^(?:tests?|__tests__|__mocks__)\//i

const PACKAGE_MANIFEST = /(?:^|\/)(?:package\.json|pyproject\.toml|setup\.py|cargo\.toml|go\.mod|composer\.json|pom\.xml|build\.gradle(?:\.kts)?)$/i

const CODE_EXTENSIONS = [...Object.values(LANG_EXTENSIONS).flat(), '.vue', '.svelte']
const CONFIG_FILE = /(?:^|\/)(?:[^/]+\.config|\.[^/]+rc)\.[cm]?[jt]s$/i

function parentFolder(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), 0))
}

/**
 * Choose the files that the grades cover: product code, not tests, docs or examples.
 * If the scan covered no product code, the grades cover every scanned file.
 *
 * @param repositoryPaths All files of the repository, which show where its packages are.
 */
export function gradedFileFilter(
  repositoryPaths: Iterable<string>,
  scannedPaths: Iterable<string>,
): (path: string) => boolean {
  const packageFolders = new Set([''])
  for (const path of repositoryPaths) {
    if (PACKAGE_MANIFEST.test(path)) packageFolders.add(parentFolder(path))
  }

  const isInSupportFolder = (path: string) => {
    for (let folder = parentFolder(path); folder; folder = parentFolder(folder)) {
      const parent = parentFolder(folder)
      const name = parent ? folder.slice(parent.length + 1) : folder
      if (SUPPORT_FOLDER.test(name) && packageFolders.has(parent)) return true
    }
    return false
  }
  const isTest = (path: string) =>
    TEST_FILE.test(path) && (TOP_LEVEL_TEST_FOLDER.test(path) || !WEB_ROUTE.test(path))
  const isProductFile = (path: string) => !isTest(path) && !DOCUMENT_FILE.test(path) && !isInSupportFolder(path)

  for (const path of scannedPaths) {
    const isCode = CODE_EXTENSIONS.some(extension => path.toLowerCase().endsWith(extension))
    if (isCode && !CONFIG_FILE.test(path) && !SKIP_VENDORED.test(path) && isProductFile(path)) return isProductFile
  }
  return () => true
}

/** Says how many findings the grades leave out, or `undefined` if they cover all of them. */
export function ungradedIssuesNotice({ ungradedIssueCount }: ScanResults): string | undefined {
  if (!ungradedIssueCount) return undefined
  const findings = ungradedIssueCount === 1 ? 'finding' : 'findings'
  return `Grades leave out ${ungradedIssueCount} ${findings} in test, docs, and example files.`
}
