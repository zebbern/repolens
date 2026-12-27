// Tree-sitter scanner — async multi-language security and quality analysis.
//
// This module runs Tree-sitter S-expression queries against non-JS/TS files
// (Python, Java, Go, Rust, C, C++, Ruby, PHP, Swift, Kotlin) to detect
// security vulnerabilities and code quality issues that regex cannot reliably catch.
//
// Must be called from an async context (scanIssuesAsync or the scanner worker).

import type { IndexedFile } from '../code-index'
import { getFileLines } from '../code-index'
import type { CodeIssue } from './types'
import {
  initTreeSitter,
  parseFile,
  queryTree,
  getLanguageForFile,
} from '@/lib/parsers/tree-sitter'
import { TREE_SITTER_RULES, getRulesForLanguage, getLanguagesWithRules } from './rules-tree-sitter'
import type { TreeSitterRule } from './rules-tree-sitter'
import { SKIP_VENDORED, isExemptFromRuleCap } from './constants'

const MAX_PER_RULE = 15

/** Maximum file size (bytes) to parse with Tree-sitter. */
const MAX_FILE_SIZE = 512_000 // 512 KB

export interface TreeSitterScanResult {
  issues: CodeIssue[]
  /** Matches dropped by the per-file rule cap, keyed by rule id. */
  ruleOverflow: Map<string, number>
}

/**
 * Run Tree-sitter-based analysis on a set of files.
 *
 * Groups files by language, loads grammars on demand, runs applicable rules,
 * and returns CodeIssue results with the counts the rule cap dropped.
 * Handles grammar/parse failures gracefully.
 */
export async function scanWithTreeSitter(
  files: Map<string, IndexedFile>,
): Promise<TreeSitterScanResult> {
  const issues: CodeIssue[] = []
  const ruleOverflow = new Map<string, number>()
  if (TREE_SITTER_RULES.length === 0) return { issues, ruleOverflow }

  const languagesWithRules = getLanguagesWithRules()

  // Group files by Tree-sitter language, filtering vendored/oversized files
  const filesByLanguage = new Map<string, Map<string, IndexedFile>>()
  for (const [path, file] of files) {
    if (SKIP_VENDORED.test(path)) continue
    if (!file.content) continue
    if (file.content.length > MAX_FILE_SIZE) continue

    const lang = getLanguageForFile(path)
    if (!lang || !languagesWithRules.has(lang)) continue

    let group = filesByLanguage.get(lang)
    if (!group) {
      group = new Map()
      filesByLanguage.set(lang, group)
    }
    group.set(path, file)
  }

  if (filesByLanguage.size === 0) return { issues, ruleOverflow }

  // Initialize Tree-sitter WASM runtime
  try {
    await initTreeSitter()
  } catch (error) {
    throw new Error(`Tree-sitter initialization failed: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    })
  }

  const seenIds = new Set<string>()

  // Process each language group
  for (const [language, langFiles] of filesByLanguage) {
    const rules = getRulesForLanguage(language)
    if (rules.length === 0) continue

    for (const [path, file] of langFiles) {
      const content = file.content
      if (!content) continue

      let tree
      try {
        tree = await parseFile(content, language)
      } catch (error) {
        throw new Error(`Tree-sitter parse failed for ${path}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        })
      }
      if (!tree) {
        throw new Error(`Tree-sitter parse failed for ${path}: parser returned no tree`)
      }

      try {
        for (const rule of rules) {
          if (rule.excludeFiles && rule.excludeFiles.test(path)) continue
          const ruleResult = await runRuleOnFileAsync(rule, tree, language, path, file)
          for (const issue of ruleResult.issues) {
            if (!seenIds.has(issue.id)) {
              seenIds.add(issue.id)
              issues.push(issue)
            }
          }
          if (ruleResult.overflow > 0) {
            ruleOverflow.set(rule.id, (ruleOverflow.get(rule.id) || 0) + ruleResult.overflow)
          }
        }
      } finally {
        tree.delete()
      }
    }
  }

  return { issues, ruleOverflow }
}

/**
 * Run a single Tree-sitter rule against a parsed syntax tree (async).
 * Returns up to MAX_PER_RULE issues, except for security and critical rules,
 * which are never capped, plus the number of further findings the cap dropped.
 */
async function runRuleOnFileAsync(
  rule: TreeSitterRule,
  tree: import('web-tree-sitter').Tree,
  language: string,
  filePath: string,
  file: IndexedFile,
): Promise<{ issues: CodeIssue[]; overflow: number }> {
  const issues: CodeIssue[] = []
  const seenIds = new Set<string>()

  let matches
  try {
    matches = await queryTree(tree, language, rule.query)
  } catch (error) {
    throw new Error(
      `Tree-sitter query failed for rule ${rule.id} on ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }

  const captureName = rule.captureName
  const capExempt = isExemptFromRuleCap(rule)
  let overflow = 0

  for (const match of matches) {
    // Find the capture node to report on
    let reportNode
    if (captureName && match.captures[captureName]) {
      reportNode = match.captures[captureName][0]
    } else {
      // Use first capture
      const firstKey = Object.keys(match.captures).find(k => !k.startsWith('_'))
      if (firstKey) {
        reportNode = match.captures[firstKey]?.[0]
      } else {
        // All captures start with _ (predicate-only), use any
        const anyKey = Object.keys(match.captures)[0]
        if (anyKey) reportNode = match.captures[anyKey]?.[0]
      }
    }

    if (!reportNode) continue

    // Special: TODO/FIXME rule — only report if comment text contains the marker
    if (rule.id === 'ts-todo-comment') {
      const text = reportNode.text
      if (!/\b(TODO|FIXME|HACK|XXX)\b/i.test(text)) continue
    }

    // Special: bare except rule — only fire when there is no exception type specified
    if (rule.id === 'ts-bare-except-py') {
      // An except_clause with no type child is a bare except
      const children = reportNode.namedChildren
      const hasType = children.some(
        c => c.type === 'identifier' || c.type === 'as_pattern' || c.type === 'tuple'
      )
      if (hasType) continue
    }

    // Special: exec(compile(...)) is one problem, reported for the outer call
    if (rule.id === 'ts-eval-py' && reportNode.text === 'compile') {
      const outerCall = reportNode.parent?.parent?.parent
      if (outerCall?.type === 'call' && /^(?:eval|exec)$/.test(outerCall.childForFieldName('function')?.text ?? '')) continue
    }

    // Special: empty catch (Java) — only fire when the block body is actually empty
    if (rule.id === 'ts-empty-catch-java') {
      const namedChildren = reportNode.namedChildren
      if (namedChildren.length > 0) continue
    }

    const line = reportNode.startPosition.row + 1 // Tree-sitter is 0-indexed
    const issueId = `${rule.id}-${filePath}-${line}`

    // Dedup before the cap so a line reported twice neither takes a slot nor overflows twice
    if (seenIds.has(issueId)) continue
    seenIds.add(issueId)

    // Per-rule cap: count what is dropped so the scan can report it as rule overflow
    if (issues.length >= MAX_PER_RULE && !capExempt) {
      overflow++
      continue
    }

    const column = reportNode.startPosition.column
    const snippet = getSnippetAtLine(file, line)

    issues.push({
      id: issueId,
      ruleId: rule.id,
      category: rule.category,
      severity: rule.severity,
      title: rule.title,
      description: rule.description,
      file: filePath,
      line,
      column,
      snippet,
      suggestion: rule.suggestion,
      cwe: rule.cwe,
      owasp: rule.owasp,
      confidence: rule.confidence ?? 'medium',
    })
  }

  return { issues, overflow }
}

/** Extract a trimmed snippet from the file at the given 1-based line number. */
function getSnippetAtLine(file: IndexedFile, line: number): string {
  const fileLines = getFileLines(file)
  if (line < 1 || line > fileLines.length) return ''
  return fileLines[line - 1].trim()
}
