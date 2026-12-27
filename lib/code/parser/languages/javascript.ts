// JS/TS import extraction — ESM imports, CommonJS require, and re-exports.

import type { ResolvedImport } from '../types'
import { resolveRelativeImport, resolveAliasImport } from '../utils'

const IMPORT_REGEX = /import\s+(?:(?:type\s+)?(?:(\{[^}]*\})|(\*\s+as\s+\w+)|(\w+))(?:\s*,\s*(?:(\{[^}]*\})|(\w+)))?\s+from\s+)?['"]([^'"]+)['"]/g
const REQUIRE_REGEX = /(?:const|let|var)\s+(?:(\{[^}]*\})|(\w+))\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)/g
const EXPORT_FROM_REGEX = /export\s+(?:type\s+)?(?:\{[^}]*\}|\*(?:\s+as\s+\w+)?)\s+from\s+['"]([^'"]+)['"]/g

/** `import type …` or `export type …`, but not a default import that is named `type`. */
const TYPE_STATEMENT = /^(?:import|export)\s+type\s*(?:[{*]|[\w$]+\s+from\b)/
/** `type A` in braces, but not `type as b`, which renames a value. */
const TYPE_SPECIFIER = /^type\s+(?!as\b)[\w$]/

function namesInBraces(braces: string): string[] {
  return braces.replace(/[{}]/g, '').split(',').map(name => name.trim()).filter(Boolean)
}

/** Whether a statement only names types, so that nothing of it is left when the program runs. */
function isTypeOnlyStatement(statement: string): boolean {
  if (TYPE_STATEMENT.test(statement)) return true
  const names = namesInBraces(statement.match(/^(?:import|export)\s*(\{[^}]*\})/)?.[1] ?? '')
  return names.length > 0 && names.every(name => TYPE_SPECIFIER.test(name))
}

export function extractJsImports(content: string, filePath: string, indexedPaths: Set<string>): ResolvedImport[] {
  const imports = new Map<string, ResolvedImport>()

  /** Keep the first import of a source. It is only type-only if every import of that source is. */
  const add = (source: string, specifiers: string[], isDefault: boolean, isTypeOnly: boolean) => {
    const known = imports.get(source)
    if (known) {
      if (!isTypeOnly) delete known.isTypeOnly
      return
    }
    const isRelative = source.startsWith('.') || source.startsWith('/')
    const isAlias = /^[@~#]\//.test(source)
    let resolvedPath: string | null = null
    if (isRelative) resolvedPath = resolveRelativeImport(source, filePath, indexedPaths)
    else if (isAlias) resolvedPath = resolveAliasImport(source, indexedPaths, filePath)
    imports.set(source, {
      source, resolvedPath, specifiers, isExternal: !isRelative && !isAlias, isDefault, ...(isTypeOnly && { isTypeOnly }),
    })
  }

  for (const m of content.matchAll(IMPORT_REGEX)) {
    const namedBraces = m[1] || m[4]
    const namespace = m[2]
    const defaultName = m[3] || m[5]
    const specifiers: string[] = []
    if (namedBraces) specifiers.push(...namesInBraces(namedBraces).map(name => name.replace(/\s+as\s+\w+/, '')))
    if (defaultName) specifiers.push(defaultName)
    if (namespace) specifiers.push(namespace.replace(/\*\s+as\s+/, ''))
    add(m[6], specifiers, !!defaultName, isTypeOnlyStatement(m[0]))
  }

  for (const m of content.matchAll(REQUIRE_REGEX)) {
    const specifiers = m[1] ? namesInBraces(m[1]) : []
    if (m[2]) specifiers.push(m[2])
    add(m[3], specifiers, !!m[2], false)
  }

  for (const m of content.matchAll(EXPORT_FROM_REGEX)) add(m[1], [], false, isTypeOnlyStatement(m[0]))

  return [...imports.values()]
}
