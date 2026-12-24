// Known problems — a pattern rule and a tree-sitter rule can find the same problem. It must count once.

import { TREE_SITTER_RULES } from './rules-tree-sitter'
import type { CodeIssue, IssueConfidence, IssueSeverity } from './types'

const SEVERITY: Record<IssueSeverity, number> = { info: 0, warning: 1, critical: 2 }
const CONFIDENCE: Record<IssueConfidence, number> = { low: 0, medium: 1, high: 2 }

const SAME_AS = new Map(TREE_SITTER_RULES.map(rule => [rule.id, rule.sameAs]))

/** A hardcoded password (CWE-259) is a kind of hardcoded credential (CWE-798). */
const weakness = ({ cwe }: CodeIssue) => cwe === 'CWE-259' ? 'CWE-798' : cwe

function isSameProblem(known: CodeIssue, found: CodeIssue): boolean {
  if (known.category !== found.category || SEVERITY[known.severity] < SEVERITY[found.severity]) return false
  return found.cwe ? weakness(known) === weakness(found) : known.ruleId === SAME_AS.get(found.ruleId)
}

/**
 * The tree-sitter findings that no other rule reported on the same line.
 * A known finding takes over a higher confidence, so that the list does not hide it.
 */
export function withoutKnownProblems(found: CodeIssue[], known: CodeIssue[]): CodeIssue[] {
  if (found.length === 0) return found
  const place = (issue: CodeIssue) => `${issue.file}:${issue.line}`
  const places = new Map<string, CodeIssue[]>(found.map(issue => [place(issue), []]))
  for (const issue of known) places.get(place(issue))?.push(issue)

  return found.filter(issue => {
    const same = places.get(place(issue))!.find(candidate => isSameProblem(candidate, issue))
    if (!same) return true
    const confidence = issue.confidence ?? 'medium'
    if (CONFIDENCE[confidence] > CONFIDENCE[same.confidence ?? 'medium']) same.confidence = confidence
    return false
  })
}
