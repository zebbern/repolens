import { useState, useMemo, useCallback, useRef, useEffect } from "react"
import type { FileNode } from "@/types/repository"
import type { CodeIndex } from "@/lib/code/code-index"
import { flattenFiles } from "@/lib/code/code-index"
import { fetchFileViaProxy } from "@/lib/github/client"
import { getRepoRef } from "@/lib/github/linked-tree"
import type { ContentAvailability } from "@/lib/repository"
import type { OpenTab } from "../types"
import type { RepositorySession } from '@/providers/repository-provider'

interface UseFileOperationsOptions {
  repo: { owner: string; name: string; defaultBranch: string; ref?: string } | null
  files: FileNode[]
  codeIndex: CodeIndex
  modifiedContents: Map<string, string>
  /** Pre-edit source per edited file. */
  originalContents: Map<string, string>
  navigateToFile?: string | null
  onNavigateComplete?: () => void
  /** On-demand content loader for lazy repos. */
  loadFileContent?: (path: string, session?: RepositorySession | null) => Promise<string | null>
  /** Whether file content is fully available or metadata-only. */
  contentAvailability?: ContentAvailability
  repositorySession: RepositorySession | null
  isRepositorySessionCurrent: (session: RepositorySession | null) => boolean
}

/**
 * Manages open tabs, active tab selection, folder expansion, and file
 * navigation for the code browser.
 */
export function useFileOperations({
  repo,
  files,
  codeIndex,
  modifiedContents,
  originalContents,
  navigateToFile,
  onNavigateComplete,
  loadFileContent,
  repositorySession,
  isRepositorySessionCurrent,
}: UseFileOperationsOptions) {
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([])
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null)
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())

  const activeTab = useMemo(
    () => openTabs.find(t => t.path === activeTabPath) || null,
    [openTabs, activeTabPath],
  )

  // Open a file in a new tab or switch to existing tab
  const openFile = useCallback(async (file: FileNode) => {
    if (file.type !== 'file') return
    const session = repositorySession
    if (!isRepositorySessionCurrent(session)) return
    let alreadyOpen = false
    setOpenTabs(prev => {
      const existing = prev.find(t => t.path === file.path)
      if (existing) {
        alreadyOpen = true
        return prev
      }
      return [...prev, {
        path: file.path,
        name: file.name,
        language: file.language,
        content: null,
        originalContent: null,
        isLoading: true,
        error: null,
        isModified: false,
      }]
    })
    setActiveTabPath(file.path)
    if (alreadyOpen) return

    if (repo) {
      try {
        const modified = modifiedContents.get(file.path)
        const indexed = codeIndex.files.get(file.path)
        // Edits are written into the index, so only the recorded baseline is pre-edit source.
        const originalContent = originalContents.get(file.path) ?? null

        if (modified !== undefined) {
          setOpenTabs(prev => prev.map(t =>
            t.path === file.path
              ? { ...t, content: modified, originalContent: originalContent ?? modified, isLoading: false, isModified: modified !== originalContent }
              : t
          ))
        } else if (indexed) {
          if (typeof indexed.content !== 'string' && loadFileContent) {
            // Source may live in IDB or require an on-demand fetch.
            try {
              const content = await loadFileContent(file.path, session)
              if (!isRepositorySessionCurrent(session)) return
              if (content === null) throw new Error('File content is unavailable')
              setOpenTabs(prev => prev.map(t =>
                t.path === file.path ? { ...t, content, originalContent: content, isLoading: false } : t
              ))
            } catch {
              if (!isRepositorySessionCurrent(session)) return
              setOpenTabs(prev => prev.map(t =>
                t.path === file.path ? { ...t, error: 'Failed to load file content', isLoading: false } : t
              ))
            }
          } else {
            setOpenTabs(prev => prev.map(t =>
              t.path === file.path ? { ...t, content: indexed.content ?? null, originalContent: indexed.content ?? null, isLoading: false } : t
            ))
          }
        } else {
          const content = await fetchFileViaProxy(repo.owner, repo.name, getRepoRef(repo), file.path)
          if (!isRepositorySessionCurrent(session)) return
          setOpenTabs(prev => prev.map(t =>
            t.path === file.path ? { ...t, content, originalContent: content, isLoading: false } : t
          ))
        }
      } catch {
        if (!isRepositorySessionCurrent(session)) return
        setOpenTabs(prev => prev.map(t =>
          t.path === file.path ? { ...t, error: 'Failed to load file', isLoading: false } : t
        ))
      }
    }
  }, [repo, codeIndex, modifiedContents, originalContents, loadFileContent, repositorySession, isRepositorySessionCurrent])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setOpenTabs([])
      setActiveTabPath(null)
      setExpandedFolders(new Set())
    })
    return () => { cancelled = true }
  }, [repositorySession])

  // Navigate-to-file effect (e.g. from diagram clicks)
  const lastNavigatedRef = useRef<string | null>(null)
  useEffect(() => {
    // A finished navigation clears the prop, so the same file can be opened again later.
    if (navigateToFile === lastNavigatedRef.current) return
    lastNavigatedRef.current = navigateToFile ?? null
    if (!navigateToFile) return

    const allFiles = flattenFiles(files)
    const exactFile = allFiles.find(f => f.path === navigateToFile)
    if (exactFile) {
      queueMicrotask(() => {
        void openFile(exactFile)
        onNavigateComplete?.()
      })
      return
    }
    const childFile = allFiles.find(f => f.path.startsWith(navigateToFile + '/'))
    if (childFile) {
      queueMicrotask(() => {
        void openFile(childFile)
        onNavigateComplete?.()
      })
    }
  }, [navigateToFile, files, openFile, onNavigateComplete])

  // Close a tab
  const closeTab = useCallback((path: string, e?: React.MouseEvent) => {
    e?.stopPropagation()

    setOpenTabs(prev => {
      const newTabs = prev.filter(t => t.path !== path)

      if (activeTabPath === path && newTabs.length > 0) {
        const closedIndex = prev.findIndex(t => t.path === path)
        const newActive = newTabs[Math.min(closedIndex, newTabs.length - 1)]
        setActiveTabPath(newActive?.path || null)
      } else if (newTabs.length === 0) {
        setActiveTabPath(null)
      }

      return newTabs
    })
  }, [activeTabPath])

  // Toggle folder expansion
  const toggleFolder = useCallback((path: string) => {
    setExpandedFolders(prev => {
      const next = new Set(prev)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next
    })
  }, [])

  return {
    openTabs,
    setOpenTabs,
    activeTab,
    activeTabPath,
    setActiveTabPath,
    expandedFolders,
    openFile,
    closeTab,
    toggleFolder,
  }
}
