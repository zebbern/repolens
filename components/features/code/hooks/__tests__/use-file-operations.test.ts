import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { batchIndexFiles, createEmptyIndex } from '@/lib/code/code-index'
import type { FileNode } from '@/types/repository'
import { useFileOperations } from '../use-file-operations'

const files: FileNode[] = ['a.ts', 'b.ts'].map(path => ({ path, name: path, type: 'file', language: 'typescript' }))
const codeIndex = batchIndexFiles(
  createEmptyIndex(),
  files.map(file => ({ path: file.path, content: `// ${file.path}`, language: 'typescript' })),
)
const repositorySession = { id: 1, signal: new AbortController().signal }

describe('useFileOperations navigation', () => {
  it('opens the same file again after an earlier navigation has finished', async () => {
    const onNavigateComplete = vi.fn()
    const { result, rerender } = renderHook(
      ({ navigateToFile }: { navigateToFile: string | null }) => useFileOperations({
        repo: { owner: 'acme', name: 'a', defaultBranch: 'main' },
        files,
        codeIndex,
        modifiedContents: new Map(),
        originalContents: new Map(),
        navigateToFile,
        onNavigateComplete,
        repositorySession,
        isRepositorySessionCurrent: () => true,
      }),
      { initialProps: { navigateToFile: 'a.ts' as string | null } },
    )
    await act(async () => {})
    expect(result.current.activeTabPath).toBe('a.ts')
    await act(async () => rerender({ navigateToFile: null }))

    await act(async () => { await result.current.openFile(files[1]) })
    expect(result.current.activeTabPath).toBe('b.ts')

    await act(async () => rerender({ navigateToFile: 'a.ts' }))
    expect(result.current.activeTabPath).toBe('a.ts')
    expect(onNavigateComplete).toHaveBeenCalledTimes(2)
  })
})
