import { describe, expect, it } from 'vitest'
import { buildRepoUrl, isRepositoryPath, parseGitHubUrl } from '../parser'

describe('parseGitHubUrl', () => {
  it.each([
    ['owner/repo', { owner: 'owner', repo: 'repo' }],
    ['github.com/owner/repo', { owner: 'owner', repo: 'repo' }],
    ['https://github.com/owner/repo.git', { owner: 'owner', repo: 'repo' }],
    // Only a trailing ".git" is a suffix.
    ['https://github.com/owner/owner.github.io', { owner: 'owner', repo: 'owner.github.io' }],
    ['https://github.com/owner/repo/issues/3', { owner: 'owner', repo: 'repo' }],
  ])('parses %s', (url, expected) => {
    expect(parseGitHubUrl(url)).toEqual(expected)
  })

  it('keeps the ref and path of a folder link together', () => {
    expect(parseGitHubUrl('https://github.com/o/r/tree/feat/login/src')).toEqual({
      owner: 'o', repo: 'r', refSegments: ['feat', 'login', 'src'],
    })
  })

  it('decodes a file link and reads its first line', () => {
    expect(parseGitHubUrl('https://github.com/o/r/blob/main/a%20b/c%23.ts#L10-L20')).toEqual({
      owner: 'o', repo: 'r', refSegments: ['main', 'a b', 'c#.ts'], isFile: true, line: 10,
    })
  })

  it('keeps a segment that is not valid percent-encoding', () => {
    expect(parseGitHubUrl('https://github.com/o/r/blob/main/100%.md')?.refSegments).toEqual(['main', '100%.md'])
  })

  it('drops the refs/heads and refs/tags prefix', () => {
    expect(parseGitHubUrl('https://github.com/o/r/blob/refs/heads/main/a.ts')?.refSegments).toEqual(['main', 'a.ts'])
    expect(parseGitHubUrl('https://github.com/o/r/tree/refs/tags/v1')?.refSegments).toEqual(['v1'])
  })

  it('reads pull request links', () => {
    expect(parseGitHubUrl('https://github.com/o/r/pull/42/files')).toEqual({
      owner: 'o', repo: 'r', view: 'pr-review', pullNumber: 42,
    })
    expect(parseGitHubUrl('https://github.com/o/r/pulls')).toEqual({ owner: 'o', repo: 'r', view: 'pr-review' })
    expect(parseGitHubUrl('https://github.com/o/r/pull/abc')?.pullNumber).toBeUndefined()
  })

  it('sends commit links to the history', () => {
    expect(parseGitHubUrl('https://github.com/o/r/commits/dev')).toEqual({
      owner: 'o', repo: 'r', view: 'git-history', refSegments: ['dev'],
    })
  })

  it('returns null for anything that is not a repository', () => {
    expect(parseGitHubUrl('https://gitlab.com/o/r')).toBeNull()
    expect(parseGitHubUrl('https://github.com/o')).toBeNull()
  })
})

describe('buildRepoUrl', () => {
  it('links to the repository when no ref is given', () => {
    expect(buildRepoUrl('owner', 'repo')).toBe('https://github.com/owner/repo')
  })

  it('builds a link that parses back to the same ref', () => {
    const url = buildRepoUrl('owner', 'repo', 'feat/c#-100%')
    expect(url).toBe('https://github.com/owner/repo/tree/feat/c%23-100%25')
    expect(parseGitHubUrl(url)?.refSegments?.join('/')).toBe('feat/c#-100%')
  })
})

describe('isRepositoryPath', () => {
  it('accepts repositories and GitHub pages only', () => {
    expect(isRepositoryPath(['o', 'r'])).toBe(true)
    expect(isRepositoryPath(['o', 'r', 'pull', '1'])).toBe(true)
    expect(isRepositoryPath(['o'])).toBe(false)
    expect(isRepositoryPath(['o', 'r', 'nonsense'])).toBe(false)
  })
})
