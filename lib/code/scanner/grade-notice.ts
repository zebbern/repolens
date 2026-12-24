import type { ScanResults } from './types'

/** Says how many findings the grades leave out, or `undefined` if they cover all of them. */
export function ungradedIssuesNotice({ ungradedIssueCount }: ScanResults): string | undefined {
  if (!ungradedIssueCount) return undefined
  const findings = ungradedIssueCount === 1 ? 'finding' : 'findings'
  return `Grades leave out ${ungradedIssueCount} ${findings} in test, docs, and example files.`
}
