// Graded files — chooses which files count towards the grades

import { LANG_EXTENSIONS, SKIP_VENDORED } from './constants'
import type { ScanResults } from './types'

// A file that is graded by mistake lowers a grade. A file that is left out by mistake hides a vulnerability.
// So a file is only left out if its name or the position of its folder makes its role clear.
const TEST_FILE = /\.(?:test|spec)\.|(?:^|\/)(?:__tests__|__mocks__)\/|(?:^|\/)(?:test_[^/]*|conftest)\.py$|_test\.(?:go|rs|py)$/i
const DOCUMENT_FILE = /\.(?:mdx?|rst)$/i

/** Folders that count at the top of a repository or package. Deeper in, they often hold product code. */
const SUPPORT_FOLDER = /^(?:tests?|test-d|spec|e2e|cypress|docs?|documentation|examples?)$/i

/** Where Maven and Gradle keep tests. Any other `src/test/` can be a feature of the product. */
const JVM_TEST_FOLDER = /(?:^|\/)src\/test\/(?:java|kotlin|scala|groovy|resources)$/

const PACKAGE_MANIFEST = /(?:^|\/)(?:package\.json|pyproject\.toml|setup\.py|cargo\.toml|go\.mod|composer\.json|pom\.xml|build\.gradle(?:\.kts)?)$/i

const DJANGO_PROJECT = /(?:^|\/)manage\.py$/

const CODE_EXTENSIONS = [...Object.values(LANG_EXTENSIONS).flat(), '.vue', '.svelte']
const CONFIG_FILE = /(?:^|\/)(?:[^/]+\.config|\.[^/]+rc)\.[cm]?[jt]s$/i

/** Files that Next.js loads: the special files of the `app` folder, and everything in `pages`. */
const NEXT_FILE = /(?:^|\/)(?:app\/(?:.+\/)?(?:page|layout|template|default|loading|error|global-error|not-found|forbidden|unauthorized|route|sitemap|robots|manifest|icon|apple-icon|opengraph-image|twitter-image)|pages\/.+|middleware|proxy|instrumentation(?:-client)?)\.[jt]sx?$/

/** Type declarations, and Python files that Python or Django loads. */
const LOADED_FILE = /\.d\.[cm]?ts$|(?:^|\/)(?:__(?:init|main)__|setup|manage|apps|admin|asgi|wsgi|settings|urls|migrations\/[^/]+)\.py$/

/** Whether a tool or framework loads the file by its name, so that no other file has to import it. */
export function isLoadedByName(path: string): boolean {
  return CONFIG_FILE.test(path) || NEXT_FILE.test(path) || LOADED_FILE.test(path)
}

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
  const djangoFolders = new Set<string>()
  for (const path of repositoryPaths) {
    if (PACKAGE_MANIFEST.test(path)) packageFolders.add(parentFolder(path))
    if (DJANGO_PROJECT.test(path)) djangoFolders.add(parentFolder(path))
  }

  const isSupportFolder = (folder: string) => {
    const parent = parentFolder(folder)
    const name = folder.slice(parent ? parent.length + 1 : 0)
    if (JVM_TEST_FOLDER.test(folder)) return true
    // Every folder beside `manage.py` can be a Django app, whatever its name.
    return SUPPORT_FOLDER.test(name) && packageFolders.has(parent) && !djangoFolders.has(parent)
  }
  const knownFolders = new Map<string, boolean>([['', false]])
  const isInSupportFolder = (folder: string): boolean => {
    let known = knownFolders.get(folder)
    if (known === undefined) {
      known = isSupportFolder(folder) || isInSupportFolder(parentFolder(folder))
      knownFolders.set(folder, known)
    }
    return known
  }
  const isProductFile = (path: string) =>
    !TEST_FILE.test(path) && !DOCUMENT_FILE.test(path) && !isInSupportFolder(parentFolder(path))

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
