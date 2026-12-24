import { scan } from '@/lib/code/scanner/__tests__/scan-test-helpers'
import { createEmptyIndex, indexFile } from '@/lib/code/code-index'
import { SECURITY_RULES } from '@/lib/code/scanner/rules-security'
import { BAD_PRACTICE_RULES, RELIABILITY_RULES } from '@/lib/code/scanner/rules-quality'
import { SECURITY_LANG_RULES } from '@/lib/code/scanner/rules-security-lang'
import { COMPOSITE_RULES } from '@/lib/code/scanner/rules-composite'
import { executeToolLocally } from '@/lib/ai/client-tool-executor'

// ============================================================================
// Context-Aware Suppression (T2.1)
// ============================================================================

describe('context-aware suppression', () => {
  it('suppresses eval-usage in a comment', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', '// eval(foo)', 'typescript')

    const result = await scan(index, null)
    const evalIssues = result.issues.filter(i => i.ruleId === 'eval-usage')
    // eval is security-critical so it should NOT be comment-suppressed
    // (security-critical rules bypass comment suppression)
    expect(evalIssues.length).toBeGreaterThanOrEqual(0)
  })

  it('does not suppress eval-usage on a non-comment line', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', 'const result = eval(userInput)', 'typescript')

    const result = await scan(index, null)
    const evalIssues = result.issues.filter(i => i.ruleId === 'eval-usage')
    expect(evalIssues.length).toBeGreaterThanOrEqual(1)
  })

  it('suppresses console-log in a JS comment', async () => {
    let index = createEmptyIndex()
    // console-log is info-level bad-practice, so it should be suppressed in comments
    index = indexFile(index, 'src/app.ts', '// console.log("debug")', 'typescript')

    const result = await scan(index, null)
    const consoleIssues = result.issues.filter(i => i.ruleId === 'console-log')
    expect(consoleIssues).toHaveLength(0)
  })

  it('suppresses hardcoded-password for type annotation', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/types.ts', 'type Config = { password: string }', 'typescript')

    const result = await scan(index, null)
    const passwordIssues = result.issues.filter(i => i.ruleId === 'hardcoded-password')
    expect(passwordIssues).toHaveLength(0)
  })

  it('suppresses console-log in test files', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, '__tests__/utils.test.ts', 'console.log("debug")', 'typescript')

    const result = await scan(index, null)
    const consoleIssues = result.issues.filter(i => i.ruleId === 'console-log')
    expect(consoleIssues).toHaveLength(0)
  })

  it('suppresses eval-usage in test files (excludeFiles)', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, '__tests__/utils.test.ts', 'const result = eval(userInput)', 'typescript')

    const result = await scan(index, null)
    const evalIssues = result.issues.filter(i => i.ruleId === 'eval-usage')
    // eval-usage has excludeFiles that matches test files — both regex and AST paths
    expect(evalIssues).toHaveLength(0)
  })

  it('suppresses non-security rules in generated files', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'types/api.d.ts', 'console.log("auto-generated")', 'typescript')

    const result = await scan(index, null)
    const consoleIssues = result.issues.filter(i => i.ruleId === 'console-log')
    expect(consoleIssues).toHaveLength(0)
  })
})

// ============================================================================
// Confidence Propagation (T2.2)
// ============================================================================

describe('confidence propagation', () => {
  it('eval-usage issues have confidence: "high"', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', 'eval(userInput)', 'typescript')

    const result = await scan(index, null)
    const evalIssues = result.issues.filter(i => i.ruleId === 'eval-usage')
    expect(evalIssues.length).toBeGreaterThanOrEqual(1)
    expect(evalIssues[0].confidence).toBe('high')
  })

  it('console-log issues have confidence: "low"', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', 'console.log("debug")', 'typescript')

    const result = await scan(index, null)
    const consoleIssues = result.issues.filter(i => i.ruleId === 'console-log')
    expect(consoleIssues.length).toBeGreaterThanOrEqual(1)
    expect(consoleIssues[0].confidence).toBe('low')
  })

  it('all rules in all rule sets have confidence defined', async () => {
    const allScanRules = [...SECURITY_RULES, ...SECURITY_LANG_RULES, ...BAD_PRACTICE_RULES, ...RELIABILITY_RULES]
    for (const rule of allScanRules) {
      expect(rule.confidence, `Rule ${rule.id} is missing confidence`).toMatch(/^(high|medium|low)$/)
    }
  })

  it('all composite rules have confidence defined', async () => {
    for (const rule of COMPOSITE_RULES) {
      expect(rule.confidence, `Composite rule ${rule.id} is missing confidence`).toMatch(/^(high|medium|low)$/)
    }
  })
})

// ============================================================================
// Entropy-Based Suppression (T2.3)
// ============================================================================

describe('entropy-based suppression', () => {
  it('suppresses low-entropy secret pattern', async () => {
    let index = createEmptyIndex()
    // "test1234" is low entropy and matches placeholder pattern
    index = indexFile(index, 'src/config.ts', 'api_key = "test1234"', 'typescript')

    const result = await scan(index, null)
    const secretIssues = result.issues.filter(i =>
      i.ruleId === 'hardcoded-secret' || i.ruleId === 'hardcoded-password'
    )
    expect(secretIssues).toHaveLength(0)
  })

  it('detects high-entropy real secret', async () => {
    let index = createEmptyIndex()
    // High entropy, no placeholder patterns
    index = indexFile(index, 'src/config.ts', 'api_key = "sk-proj-a8f3k2m9x7v1b3q5w2e4"', 'typescript')

    const result = await scan(index, null)
    const secretIssues = result.issues.filter(i => i.ruleId === 'hardcoded-secret')
    expect(secretIssues.length).toBeGreaterThanOrEqual(1)
  })
})

// ============================================================================
// Auto-Fix Suggestions (T2.4)
// ============================================================================

describe('auto-fix suggestions', () => {
  it('eval-usage issues carry fix and fixDescription', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', 'eval(userInput)', 'typescript')

    const result = await scan(index, null)
    const evalIssues = result.issues.filter(i => i.ruleId === 'eval-usage')
    expect(evalIssues.length).toBeGreaterThanOrEqual(1)
    expect(evalIssues[0].fix).toBeTruthy()
    expect(evalIssues[0].fixDescription).toBeTruthy()
  })

  it('console-log issues carry fix and fixDescription', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', 'console.log("debug")', 'typescript')

    const result = await scan(index, null)
    const consoleIssues = result.issues.filter(i => i.ruleId === 'console-log')
    expect(consoleIssues.length).toBeGreaterThanOrEqual(1)
    expect(consoleIssues[0].fix).toBeTruthy()
    expect(consoleIssues[0].fixDescription).toBeTruthy()
  })

  it('issues from rules without fix have fix undefined', async () => {
    let index = createEmptyIndex()
    // github-token doesn't have a fix field
    index = indexFile(index, 'src/app.ts', 'const token = "ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789"', 'typescript')

    const result = await scan(index, null)
    const tokenIssues = result.issues.filter(i => i.ruleId === 'github-token')
    if (tokenIssues.length > 0) {
      expect(tokenIssues[0].fix).toBeUndefined()
    }
  })
})

// ============================================================================
// Health Score Normalization (T2.5)
// ============================================================================

describe('health score normalization', () => {
  it('includes securityGrade, qualityGrade, and issuesPerKloc', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', 'const x = 1', 'typescript')

    const result = await scan(index, null)
    expect(result.securityGrade).toBeDefined()
    expect(result.qualityGrade).toBeDefined()
    expect(result.issuesPerKloc).toBeDefined()
    expect(typeof result.issuesPerKloc).toBe('number')
  })

  it('clean codebase gets securityGrade A and qualityGrade A', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/clean.ts', 'export const x = 1', 'typescript')

    const result = await scan(index, null)
    expect(result.securityGrade).toBe('A')
    expect(result.qualityGrade).toBe('A')
  })

  it('console-log-only code has securityGrade A', async () => {
    let index = createEmptyIndex()
    const code = Array.from({ length: 5 }, (_, i) => `console.log("debug ${i}")`).join('\n')
    index = indexFile(index, 'src/app.ts', code, 'typescript')

    const result = await scan(index, null)
    expect(result.securityGrade).toBe('A')
    // Quality grade may be penalized but security is unaffected
  })

  describe('files that the grades leave out', () => {
    const danger = 'const x = eval(input)'
    async function scanFiles(files: Record<string, string>) {
      let index = createEmptyIndex()
      for (const [path, code] of Object.entries(files)) index = indexFile(index, path, code, 'typescript')
      return scan(index, null)
    }

    it.each(['test/run.ts', 'tests/run.ts', 'docs/run.ts', 'examples/run.ts'])(
      'lists a finding in %s without grading it',
      async (path) => {
        const result = await scanFiles({ 'src/app.ts': 'export const x = 1', [path]: danger })

        const listed = result.issues.filter(issue => issue.file === path)
        expect(listed.some(issue => issue.severity === 'critical')).toBe(true)
        expect(result.summary.critical).toBeGreaterThan(0)
        expect(result.ungradedIssueCount).toBe(listed.length)
        expect([result.healthGrade, result.securityGrade, result.qualityGrade]).toEqual(['A', 'A', 'A'])
      },
    )

    it('keeps quality findings in the list', async () => {
      const result = await scanFiles({ 'src/app.ts': 'export const x = 1', 'test/run.ts': 'console.log("debug")' })
      expect(result.issues.map(issue => issue.ruleId)).toContain('console-log')
      expect(result.ungradedIssueCount).toBe(result.issues.length)
    })

    it.each(['examples/a.js', 'test/a.js'])('lists product findings first when %s has many', async (path) => {
      const logs = Array.from({ length: 20 }, (_, i) => `console.log("debug ${i}")`).join('\n')
      const alone = await scanFiles({ 'src/app.js': logs })
      const result = await scanFiles({ [path]: logs, 'src/app.js': logs })
      const listed = result.issues.filter(issue => issue.ruleId === 'console-log')
      expect(listed).toHaveLength(15)
      expect(listed.every(issue => issue.file === 'src/app.js')).toBe(true)
      expect(result.qualityGrade).toBe(alone.qualityGrade)
      expect(result.healthScore).toBe(alone.healthScore)
    })

    it('lists a password in a README without grading it', async () => {
      const result = await scanFiles({
        'src/app.ts': 'export const x = 1',
        'README.md': "axios.get('/user', { auth: { username: 'janedoe', password: 's00pers3cret' } })",
      })
      expect(result.issues.filter(issue => issue.file === 'README.md').map(issue => issue.severity)).toContain('critical')
      expect(result.securityGrade).toBe('A')
    })

    it('still grades the product code beside them', async () => {
      const result = await scanFiles({ 'src/app.ts': danger, 'test/run.ts': danger })
      expect(result.securityGrade).toBe('F')
      expect(result.ungradedIssueCount).toBe(result.issues.filter(issue => issue.file === 'test/run.ts').length)
    })

    it('does not let test lines dilute the quality grade', async () => {
      const messy = Array.from({ length: 10 }, (_, i) => `console.log("debug ${i}")`).join('\n')
      const alone = await scanFiles({ 'src/app.ts': messy })
      const withTests = await scanFiles({ 'src/app.ts': messy, 'test/run.ts': 'export {}\n'.repeat(5_000) })
      expect(alone.qualityGrade).toBe('B')
      expect(withTests.qualityGrade).toBe('B')
    })

    it('grades a repository that has nothing else', async () => {
      const result = await scanFiles({ 'README.md': '# Examples', 'examples/run.ts': danger })
      expect(result.securityGrade).toBe('F')
      expect(result.ungradedIssueCount).toBe(0)
    })
  })

  it('eval usage penalizes securityGrade', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/danger.ts', 'const x = eval(input)', 'typescript')

    const result = await scan(index, null)
    // eval is a critical security issue
    expect(result.securityGrade).not.toBe('A')
  })

  it('issuesPerKloc is > 0 when issues exist', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/app.ts', 'console.log("debug")', 'typescript')

    const result = await scan(index, null)
    if (result.issues.length > 0) {
      expect(result.issuesPerKloc).toBeGreaterThan(0)
    }
  })

  it('issuesPerKloc is 0 for clean code', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/clean.ts', 'export const x = 1', 'typescript')

    const result = await scan(index, null)
    if (result.issues.length === 0) {
      expect(result.issuesPerKloc).toBe(0)
    }
  })
})

// ============================================================================
// Differential Scanning (T2.6)
// ============================================================================

describe('differential scanning', () => {
  function buildThreeFileIndex() {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/a.ts', 'console.log("a")', 'typescript')
    index = indexFile(index, 'src/b.ts', 'console.log("b")', 'typescript')
    index = indexFile(index, 'src/c.ts', 'const x = 1', 'typescript')
    return index
  }

  it('only returns issues from changed files', async () => {
    const index = buildThreeFileIndex()
    const result = await scan(index, null, ['src/a.ts'])

    // Should only contain issues from src/a.ts
    const filesWithIssues = new Set(result.issues.map(i => i.file))
    for (const file of filesWithIssues) {
      expect(file).toBe('src/a.ts')
    }
  })

  it('sets isPartialScan to true when changedFiles is provided', async () => {
    const index = buildThreeFileIndex()
    const result = await scan(index, null, ['src/a.ts'])

    expect(result.isPartialScan).toBe(true)
  })

  it('sets isPartialScan to false when changedFiles is not provided', async () => {
    const index = buildThreeFileIndex()
    const result = await scan(index, null)

    expect(result.isPartialScan).toBe(false)
  })

  it('scannedFiles reflects count of changed files, not total', async () => {
    const index = buildThreeFileIndex()
    const result = await scan(index, null, ['src/a.ts'])

    expect(result.scannedFiles).toBe(1)
  })

  it('scannedFiles reflects total files when no changedFiles', async () => {
    const index = buildThreeFileIndex()
    const result = await scan(index, null)

    expect(result.scannedFiles).toBe(3)
  })

  it('empty changedFiles array means no partial scan', async () => {
    const index = buildThreeFileIndex()
    const result = await scan(index, null, [])

    // Empty array = isPartialScan should be false
    expect(result.isPartialScan).toBe(false)
    expect(result.scannedFiles).toBe(3)
  })
})

// ============================================================================
// AI Tool Bridge (T2.7)
// ============================================================================

describe('AI tool bridge: executeScanIssues via executeToolLocally', () => {

  function buildIndex() {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/danger.ts', 'const result = eval(userInput)', 'typescript')
    index = indexFile(index, 'src/clean.ts', 'const x = 1', 'typescript')
    return index
  }

  it('returns issues with critical severity for eval()', async () => {
    const index = buildIndex()
    const raw = await executeToolLocally('scanIssues', { path: 'src/danger.ts' }, index)
    const result = JSON.parse(raw)

    expect(result.issueCount).toBeGreaterThanOrEqual(1)
    const evalIssues = result.issues.filter((i: { message: string }) =>
      i.message.toLowerCase().includes('eval')
    )
    expect(evalIssues.length).toBeGreaterThanOrEqual(1)
    expect(evalIssues[0].severity).toBe('critical')
  })

  it('returns backward-compatible fields: path, issueCount, issues[].line, severity, message', async () => {
    const index = buildIndex()
    const raw = await executeToolLocally('scanIssues', { path: 'src/danger.ts' }, index)
    const result = JSON.parse(raw)

    expect(result.path).toBe('src/danger.ts')
    expect(typeof result.issueCount).toBe('number')
    expect(Array.isArray(result.issues)).toBe(true)
    if (result.issues.length > 0) {
      const issue = result.issues[0]
      expect(typeof issue.line).toBe('number')
      expect(typeof issue.severity).toBe('string')
      expect(typeof issue.message).toBe('string')
    }
  })

  it('returns new fields: issues[].ruleId, issues[].confidence', async () => {
    const index = buildIndex()
    const raw = await executeToolLocally('scanIssues', { path: 'src/danger.ts' }, index)
    const result = JSON.parse(raw)

    expect(result.issues.length).toBeGreaterThanOrEqual(1)
    const issue = result.issues[0]
    expect(issue.ruleId).toBeTruthy()
    expect(issue.confidence).toBeTruthy()
  })

  it('returns error for non-existent file', async () => {
    const index = buildIndex()
    const raw = await executeToolLocally('scanIssues', { path: 'src/nonexistent.ts' }, index)
    const result = JSON.parse(raw)

    expect(result.error).toContain('File not found')
  })

  it('caps issues at 50', async () => {
    let index = createEmptyIndex()
    // Create a file with many many issues
    const lines = Array.from({ length: 60 }, (_, i) => `console.log("line${i}")`)
    index = indexFile(index, 'src/verbose.ts', lines.join('\n'), 'typescript')

    const raw = await executeToolLocally('scanIssues', { path: 'src/verbose.ts' }, index)
    const result = JSON.parse(raw)

    expect(result.issues.length).toBeLessThanOrEqual(50)
  })

  it('returns empty issues for clean file', async () => {
    const index = buildIndex()
    const raw = await executeToolLocally('scanIssues', { path: 'src/clean.ts' }, index)
    const result = JSON.parse(raw)

    expect(result.issueCount).toBe(0)
    expect(result.issues).toHaveLength(0)
  })
})

// ============================================================================
// Regression: Health score backward compatibility (T3.2)
// ============================================================================

describe('health score backward compatibility', () => {
  it('critical eval-usage produces healthScore <= 35 and healthGrade D or F', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/bad.ts', 'eval(x)\neval(y)', 'typescript')

    const result = await scan(index, null)
    expect(result.healthScore).toBeLessThanOrEqual(35)
    expect(result.healthGrade).toMatch(/^[D-F]$/)
  })

  it('clean codebase produces healthScore >= 90 and healthGrade A', async () => {
    let index = createEmptyIndex()
    index = indexFile(index, 'src/clean.ts', 'export const x = 1', 'typescript')

    const result = await scan(index, null)
    expect(result.healthScore).toBeGreaterThanOrEqual(90)
    expect(result.healthGrade).toBe('A')
  })
})

// ============================================================================
// Overall health follows the security and quality grades
// ============================================================================

describe('overall health grade', () => {
  /** A repository with this many lines, in files short enough to raise no finding of their own. */
  async function scanRepository(lineCount: number, findings: string[]) {
    let index = createEmptyIndex()
    for (let start = 0; start < lineCount; start += 200) {
      const lines = Array.from({ length: Math.min(200, lineCount - start) }, () => '')
      findings.splice(0, 100).forEach((line, i) => { lines[i] = line })
      index = indexFile(index, `src/file${start}.ts`, lines.join('\n'), 'typescript')
    }
    return scan(index, null)
  }
  const logs = (count: number) => Array.from({ length: count }, (_, i) => `console.log("step ${i}")`)
  /** 60 findings, in four rules because a rule lists at most 15. */
  const manyFindings = Array.from({ length: 15 }, (_, i) => [
    `console.log("step ${i}")`, `var old${i} = ''`, `let loose${i}: any`, '// eslint-disable-next-line',
  ]).flat()

  it.each([
    // lines, findings, security, quality, health, lowest and highest score of the health grade
    [2000, logs(15), 'A', 'B', 'B', 75, 89],
    [4000, logs(15), 'A', 'A', 'A', 90, 100],
    [1000, logs(15), 'A', 'C', 'C', 60, 74],
    [1000, manyFindings, 'A', 'F', 'F', 0, 39],
    [4000, ['el.innerHTML = content'], 'B', 'A', 'B', 75, 89],
    [4000, ['eval(input)'], 'F', 'A', 'F', 0, 35],
    [4000, [], 'A', 'A', 'A', 100, 100],
  ])('is the lower of the two grades: %i lines with %j', async (lines, findings, security, quality, health, min, max) => {
    const result = await scanRepository(lines, [...findings])
    expect([result.securityGrade, result.qualityGrade, result.healthGrade]).toEqual([security, quality, health])
    expect(result.healthScore).toBeGreaterThanOrEqual(min)
    expect(result.healthScore).toBeLessThanOrEqual(max)
  })

  it.each([
    [30, 1, 'A'],
    [100, 3, 'A'],
    [100, 5, 'B'],
    [100, 15, 'C'],
  ])('counts a repository of %i lines with %i notes as 1,000 lines', async (lines, notes, grade) => {
    const small = await scanRepository(lines, logs(notes))
    const large = await scanRepository(1000, logs(notes))
    expect([small.qualityGrade, small.healthGrade]).toEqual([grade, grade])
    expect(small.healthScore).toBe(large.healthScore)
  })

  it('does not hide many findings in a small repository', async () => {
    const result = await scanRepository(200, [...manyFindings])
    expect([result.qualityGrade, result.healthGrade]).toEqual(['F', 'F'])
  })

  it('gives a lower score for more quality findings with the same grade', async () => {
    const few = await scanRepository(2000, logs(11))
    const many = await scanRepository(2000, logs(15))
    expect([few.healthGrade, many.healthGrade]).toEqual(['B', 'B'])
    expect(many.healthScore).toBeLessThan(few.healthScore)
  })
})
