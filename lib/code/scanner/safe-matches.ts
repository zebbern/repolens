// Safe matches — recognises code that a rule's pattern matches, but that is not what the rule looks for.
// Rules match one line at a time. The checks here can also look at the lines around it.

import { classifyLine } from './context-classifier'

/** Enough text for a long JSX tag or import. It also keeps the work on minified lines small. */
const NEARBY_CHARS = 2000

interface RuleMatch {
  ruleId: string
  path: string
  lines: string[]
  lineIndex: number
  match: RegExpExecArray
  blockCommentLines?: Set<number>
}

const CHECKS: Record<string, (match: RuleMatch) => boolean> = {
  'hardcoded-secret': isPlaceholderInComment,
  'flask-secret-key-hardcoded': isPlaceholderInComment,
  'react-target-blank-noopener': hasRelInSameTag,
  'prototype-pollution-proto': isOwnPrototypeFallback,
  'command-injection-require-cp': importsOnlyShellFreeFunctions,
  'redos-dynamic-regex': isConstantPattern,
}

/** Whether this match is known to be harmless, so that the rule must not report it. */
export function isSafeMatch(match: RuleMatch): boolean {
  return Object.hasOwn(CHECKS, match.ruleId) && CHECKS[match.ruleId](match)
}

function textBefore({ lines, lineIndex, match }: RuleMatch): string {
  let text = lines[lineIndex].slice(Math.max(0, match.index - NEARBY_CHARS), match.index)
  for (let i = lineIndex - 1; i >= 0 && text.length < NEARBY_CHARS; i--) text = `${lines[i].slice(-NEARBY_CHARS)}\n${text}`
  return text.slice(-NEARBY_CHARS)
}

/** The text from the start of the match. */
function textFrom({ lines, lineIndex, match }: RuleMatch): string {
  let text = lines[lineIndex].slice(match.index, match.index + NEARBY_CHARS)
  for (let i = lineIndex + 1; i < lines.length && text.length < NEARBY_CHARS; i++) text += `\n${lines[i].slice(0, NEARBY_CHARS)}`
  return text.slice(0, NEARBY_CHARS)
}

/** Documentation says `SECRET_KEY = 'development key'`. A leaked secret in a comment does not consist of short words. */
function isPlaceholderInComment({ path, lines, lineIndex, match, blockCommentLines }: RuleMatch): boolean {
  const value = match[0].match(/["']([^"']*)["']$/)?.[1]
  if (!value || !/^[A-Z]?[a-z]{1,14}(?:[ _-][A-Z]?[a-z]{1,14})*$/.test(value)) return false
  return classifyLine(lines[lineIndex], path, blockCommentLines, lineIndex).isComment
}

/** The index after the `>` that closes the tag at the start of `text`, or -1. */
function endOfTag(text: string): number {
  let quote = ''
  let braces = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'" || char === '`') quote = char
    else if (char === '{') braces++
    else if (char === '}') braces--
    else if (char === '>' && braces === 0) return i + 1
  }
  return -1
}

function hasRelInSameTag(match: RuleMatch): boolean {
  const before = textBefore(match)
  const tagStart = Math.max(...Array.from(before.matchAll(/<[A-Za-z]/g), tag => tag.index), -1)
  if (tagStart < 0) return false
  const tag = before.slice(tagStart) + textFrom(match)
  const end = endOfTag(tag)
  // The tag must not close before the match.
  if (end <= before.length - tagStart) return false
  const rel = tag.slice(0, end).match(/\srel\s*=\s*(?:\{\s*)?["'`]([^"'`]*)["'`]/)?.[1] ?? ''
  // `noreferrer` implies `noopener`.
  return /\b(?:noopener|noreferrer)\b/i.test(rel)
}

/** `this.__proto__ = actualProto` stands in for Object.setPrototypeOf() and changes only the new object. */
function isOwnPrototypeFallback(match: RuleMatch): boolean {
  return /(?:\b_?this|\(\s*_?this\s+as\s+\w+\s*\))\s*\.$/.test(textBefore(match))
    && /^__proto__\s*=\s*[\w$.]*proto(?:type)?\s*;?\s*$/i.test(match.lines[match.lineIndex].slice(match.match.index))
}

const SHELL_FREE_IMPORT = /^(?:execFile|execFileSync|spawn|spawnSync|fork|(?:ChildProcess|ExecFile|Fork|Spawn)\w*)$/
const USES_SHELL = /\bshell\b\s*[:,}]|["'`](?:[\w./\\:-]*[/\\])?(?:sh|bash|dash|zsh|ksh|cmd|powershell|pwsh)(?:\.exe)?["'`]/i

/** The rule warns about shells. These functions start none, unless the file asks for one. */
function importsOnlyShellFreeFunctions(match: RuleMatch): boolean {
  const names = textBefore(match)
    .match(/(?:^|[\s;])(?:import(?:\s+type)?|const|let|var)\s*\{([^{}]*)\}\s*=?\s*$/)?.[1]
    .split(',')
    .map(name => name.trim().replace(/^type\s+/, '').split(/[\s:]/)[0])
    .filter(Boolean)
  return !!names?.length
    && names.every(name => SHELL_FREE_IMPORT.test(name))
    && !match.lines.some(line => USES_SHELL.test(line))
}

/** The file declares the pattern as one written-out string, and uses that name only to build regular expressions. */
function isConstantPattern(match: RuleMatch): boolean {
  const name = textFrom(match).match(/^new\s+RegExp\s*\(\s*(\w+)\s*[,)]/)?.[1]
  if (!name) return false
  const declaration = new RegExp(`\\bconst\\s+${name}\\s*(?::\\s*string\\s*)?=\\s*(["'\`])((?:(?!\\1)[^\\\\]|\\\\.)*)\\1\\s*;?\\s*$`)
  const uses = new RegExp(`\\b${name}\\b`, 'g')
  let declarations = 0
  for (const line of match.lines) {
    if (!line.includes(name)) continue
    const [, quote, pattern] = line.match(declaration) ?? []
    if (quote && !(quote === '`' && pattern.includes('${'))) declarations++
    else if (line.replace(new RegExp(`\\bRegExp\\s*\\(\\s*${name}\\s*[,)]`, 'g'), '').search(uses) >= 0) return false
  }
  return declarations === 1
}

const FIXED_EVAL = /\b(?:new\s+Function|Function|eval)\s*\(\s*(["'`])((?:(?!\1)[^\\])*)\1\s*\)/g
const EVAL_CALL = /\b(?:Function|eval)\s*\(/

/** Whether every eval() or Function() on the line runs text that is written out there, so that no input reaches it. */
export function evaluatesOnlyFixedText(line: string): boolean {
  let found = false
  const rest = line.replace(FIXED_EVAL, (call, quote: string, code: string) => {
    if (EVAL_CALL.test(code) || (quote === '`' && code.includes('${'))) return call
    found = true
    return ''
  })
  return found && !EVAL_CALL.test(rest)
}
