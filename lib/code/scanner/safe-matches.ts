// Safe matches — recognises code that a rule's pattern matches, but that is not what the rule looks for.
// Rules match one line at a time. The checks here can also look at the lines around it.

import { PY, RUBY, SHELL } from './constants'

/** Enough text for a long JSX tag or import. It also keeps the work on minified lines small. */
const NEARBY_CHARS = 2000
/** Longer lines are minified or data. The checks that read a whole file do not look into them. */
const MAX_LINE_CHARS = 1000

interface RuleMatch {
  ruleId: string
  path: string
  lines: string[]
  lineIndex: number
  match: RegExpExecArray
}

const CHECKS: Record<string, (match: RuleMatch) => boolean> = {
  'hardcoded-secret': isPlaceholderInComment,
  'hardcoded-password': isPlaceholderInComment,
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

/** Remember what a check found in a file. Reading the file again for every match would take quadratic time. */
function oncePerFile<T>(read: (lines: string[]) => T): (lines: string[]) => T {
  const results = new WeakMap<string[], { value: T }>()
  return lines => {
    let result = results.get(lines)
    if (!result) {
      result = { value: read(lines) }
      results.set(lines, result)
    }
    return result.value
  }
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

// ---------------------------------------------------------------------------
// Placeholders in comments
// ---------------------------------------------------------------------------

const HASH_COMMENT_FILES = new Set([...PY, ...RUBY, ...SHELL, '.yml', '.yaml', '.toml'])

/** Indices of the lines that start inside a Python docstring. */
const docstringLines = oncePerFile(lines => {
  const inside = new Set<number>()
  let quote = ''
  for (let i = 0; i < lines.length; i++) {
    if (quote) inside.add(i)
    // Quotes in a line that long are not worth the time. Without them the state is unknown.
    if (lines[i].length > MAX_LINE_CHARS) break
    let rest = lines[i]
    while (rest) {
      if (quote) {
        const end = rest.indexOf(quote)
        if (end < 0) break
        rest = rest.slice(end + 3)
        quote = ''
      }
      const start = Array.from(rest.matchAll(/"""|'''|#.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g))
        .find(([token]) => token === '"""' || token === "'''")
      if (!start) break
      quote = start[0]
      rest = rest.slice(start.index + 3)
    }
  }
  return inside
})

/** Stricter than classifyLine(), which takes `#apiKey` in a class and code after a glob such as `src/*` for comments. */
function isInComment({ path, lines, lineIndex }: RuleMatch): boolean {
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase()
  if (!HASH_COMMENT_FILES.has(extension)) return /^\s*(?:\/\/|\/\*|\*\s)/.test(lines[lineIndex])
  return /^\s*#/.test(lines[lineIndex]) || (PY.includes(extension) && docstringLines(lines).has(lineIndex))
}

/** Documentation says `SECRET_KEY = 'development key'`. A leaked secret in a comment is not two or three short words. */
function isPlaceholderInComment(match: RuleMatch): boolean {
  const value = match.match[0].match(/["']([^"']*)["']$/)?.[1]
  return !!value && /^[A-Z]?[a-z]{1,14}(?:[ _-][A-Z]?[a-z]{1,14}){0,2}$/.test(value) && isInComment(match)
}

// ---------------------------------------------------------------------------
// JSX tags
// ---------------------------------------------------------------------------

/**
 * The attributes of the tag that starts at `start`, without comments and without what is inside braces, except
 * for `rel={...}`. Null if the tag closes before `position`, if `position` is inside braces, or if the tag does not end.
 */
function readTag(text: string, start: number, position: number): string | null {
  let attributes = ''
  let quote = ''
  let depth = 0
  let keepBraces = false
  for (let i = start; i < text.length; i++) {
    if (i === position && (depth > 0 || quote)) return null
    const char = text[i]
    if (!quote && char === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const end = text[i + 1] === '/' ? text.indexOf('\n', i) : text.indexOf('*/', i + 2) + 1
      if (end <= 0 || (i < position && end >= position)) return null
      i = end
      continue
    }
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'" || char === '`') quote = char
    else if (char === '{') {
      if (depth++ === 0) keepBraces = /\srel\s?=\s?$/.test(attributes.slice(-8))
      continue
    } else if (char === '}') {
      depth--
      continue
    } else if (char === '>' && depth === 0) return i > position ? attributes : null
    if (depth === 0 || keepBraces) attributes += char
  }
  return null
}

function hasRelInSameTag(match: RuleMatch): boolean {
  const before = textBefore(match)
  const text = before + textFrom(match)
  // The nearest tag start may belong to an element inside an attribute, such as icon={<Icon />}.
  for (const start of Array.from(before.matchAll(/<[A-Za-z]/g), tag => tag.index).reverse().slice(0, 10)) {
    const attributes = readTag(text, start, before.length)
    if (attributes === null) continue
    const rel = attributes.match(/\srel\s?=\s?["'`]([^"'`]*)["'`]/)?.[1] ?? ''
    // `noreferrer` implies `noopener`.
    return /\b(?:noopener|noreferrer)\b/i.test(rel)
  }
  return false
}

// ---------------------------------------------------------------------------
// Prototypes
// ---------------------------------------------------------------------------

/** `this.__proto__ = actualProto` stands in for Object.setPrototypeOf() and changes only the new object. */
function isOwnPrototypeFallback(match: RuleMatch): boolean {
  return /(?:\b_?this|\(\s*_?this\s+as\s+\w+\s*\))\s*\.$/.test(textBefore(match))
    && /^__proto__\s*=\s*(?:\w*proto|\w+\.prototype);?$/i.test(match.lines[match.lineIndex].slice(match.match.index).trimEnd())
}

// ---------------------------------------------------------------------------
// child_process
// ---------------------------------------------------------------------------

const SHELL_FREE_IMPORT = /^(?:execFile|execFileSync|spawn|spawnSync|fork|(?:ChildProcess|ExecFile|Fork|Spawn)\w*)$/
/** An option, a variable or a program that is a shell. `shell: false` is not. */
const USES_SHELL = /\bshell\b(?!["']?\s?:\s?false\b)|\bcomspec\b|["'`/\\](?:sh|bash|dash|zsh|ksh|cmd|powershell|pwsh)(?:\.exe)?(?:["'`]|\s+[-/])/i
const usesShell = oncePerFile(lines => lines.some(line => !/^\s*(?:\/\/|\*)/.test(line) && USES_SHELL.test(line)))

/** The rule warns about shells. These functions start none, unless the file asks for one. */
function importsOnlyShellFreeFunctions(match: RuleMatch): boolean {
  const names = textBefore(match)
    .match(/(?:^|[\s;])(?:import(?:\s+type)?|const|let|var)\s*\{([^{}]*)\}\s*=?\s*$/)?.[1]
    .split(',')
    .map(name => name.trim().replace(/^type\s+/, '').split(/[\s:]/)[0])
    .filter(Boolean)
  return !!names?.length && names.every(name => SHELL_FREE_IMPORT.test(name)) && !usesShell(match.lines)
}

// ---------------------------------------------------------------------------
// Constant text
// ---------------------------------------------------------------------------

/** A string that is written out: no `${}`, and no escapes that hide characters. */
const FIXED_TEXT = [
  '"(?:[^"\\\\]|\\\\[^xu\\d])*"',
  "'(?:[^'\\\\]|\\\\[^xu\\d])*'",
  '`(?:[^`\\\\$]|\\$(?!\\{)|\\\\[^xu\\d])*`',
].join('|')

const CONSTANT = /^\s*(?:export\s+)?const\s+(\w+)\s*(?::\s*string\s*)?=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\$]|\$(?!\{)|\\.)*`)(?:\s+as\s+const)?\s*(;?)\s*(?:\/\/.*)?$/

/** Names that a file declares once, as a constant string, and that no parameter can hide. */
const constantStrings = oncePerFile(lines => {
  const constants = new Set<string>()
  const declarations = new Map<string, number>()
  const otherUses = new Set<string>()
  const add = (name: string) => declarations.set(name, (declarations.get(name) ?? 0) + 1)
  for (let i = 0; i < lines.length; i++) {
    // Long lines can hide a second declaration, so nothing is certain then.
    if (lines[i].length > MAX_LINE_CHARS) return new Set<string>()
    if (/^\s*(?:\/\/|\*)/.test(lines[i])) continue
    for (const [, name] of lines[i].matchAll(/\b(?:const|let|var)\s+(\w+)/g)) add(name)

    const onTwoLines = /=\s*$/.test(lines[i]) && (lines[i + 1]?.length ?? 0) <= MAX_LINE_CHARS
    const [, name, , semicolon] = CONSTANT.exec(onTwoLines ? `${lines[i].trimEnd()} ${lines[i + 1] ?? ''}` : lines[i]) ?? []
    if (name) {
      const next = lines.slice(i + (onTwoLines ? 2 : 1), i + 10).find(line => line.trim())?.trim() ?? ''
      // Without a semicolon the expression can go on, as in `+ input` or `.replace(...)`.
      if (semicolon || !next || /^[\w$@}"'/{]/.test(next)) constants.add(name)
    } else {
      for (const [word] of lines[i].replace(/\bRegExp\(\s*\w+\s*[,)]/g, '').matchAll(/\w+/g)) otherUses.add(word)
    }
  }
  // By convention only constants have upper-case names. Another name can also be a parameter somewhere.
  return new Set(Array.from(constants).filter(name =>
    declarations.get(name) === 1 && (/^[A-Z][A-Z\d_]*$/.test(name) || !otherUses.has(name))))
})

function isConstantPattern(match: RuleMatch): boolean {
  const name = textFrom(match).match(/^new\s+RegExp\s*\(\s*(\w+)\s*[,)]/)?.[1]
  return !!name && constantStrings(match.lines).has(name)
}

const FIXED_EVAL = new RegExp(`\\b(?:new\\s+Function|Function|eval)\\s*\\(\\s*(?:${FIXED_TEXT})(?:\\s*,\\s*(?:${FIXED_TEXT}))*\\s*\\)`, 'g')
const EVAL_CALL = /\b(?:Function|eval)\s*\(/

/** Whether every eval() or Function() on the line runs text that is written out there, so that no input reaches it. */
export function evaluatesOnlyFixedText(line: string): boolean {
  let found = false
  const rest = line.replace(FIXED_EVAL, call => {
    if (EVAL_CALL.test(call.slice(call.indexOf('(') + 1))) return call
    found = true
    return ''
  })
  return found && !EVAL_CALL.test(rest)
}
