"use client"

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { Code2 } from "lucide-react"
import { useRepositoryData, useRepositoryActions, useRepositoryProgress, useAPIKeys, useTours, useApp } from "@/providers"
import type { CodeBrowserProps, SidebarMode, SymbolRange, InlineActionType } from "./types"
import { useFileOperations } from "./hooks/use-file-operations"
import { useSearch } from "./hooks/use-search"
import { useReplace } from "./hooks/use-replace"
import { useDownloads } from "./hooks/use-downloads"
import { scanInWorker } from "@/lib/code/issue-scanner"
import { flattenFiles } from "@/lib/code/code-index"
import type { CodeIssue } from "@/lib/code/issue-scanner"
import type { FileIssueCounts } from "./file-tree-node"
import { SearchSidebar } from "./search-sidebar"
import { SymbolOutline } from "./symbol-outline"
import { useSymbolExtraction } from "./hooks/use-symbol-extraction"
import { useSymbolRanges } from "./hooks/use-symbol-ranges"
import { useInlineActions } from "./hooks/use-inline-actions"
import { useSearchStateDispatchers } from "./hooks/use-search-state-dispatchers"
import { CodeBrowserFrame } from "./code-browser-frame"
import { CodeEditorContent } from "./code-editor-content"
import { CodeTabBar, CodeBreadcrumb } from "./code-tab-bar"
import { CodeExplorerSidebar } from "./code-explorer-sidebar"
import { InlineActionPanel } from "./inline-action-panel"
import { TourSidebar } from "./tour-sidebar"
import { TourPlayerBar } from "./tour-player-bar"
import { TourStopOverlay } from "./tour-stop-overlay"
import { useIsMobile } from "@/hooks/use-mobile"

export function CodeBrowser({ navigateToFile, navigateToLine, onNavigateComplete }: CodeBrowserProps) {
  const { repo, files, codeIndex, codebaseAnalysis, repositorySession } = useRepositoryData()
  const { updateCodeIndex, setModifiedContents, setOriginalContents, getFileContent, loadFileContent, setSearchState, isRepositorySessionCurrent } = useRepositoryActions()
  const { indexingProgress: sharedIndexingProgress, modifiedContents, originalContents, contentAvailability, contentLoadingStats, searchState } = useRepositoryProgress()

  // Tours
  const {
    tours,
    activeTour,
    activeStopIndex,
    isPlaying,
    loadTours,
    createTour,
    deleteTour,
    startTour,
    stopTour,
    goToStop,
    nextStop,
    prevStop,
  } = useTours()

  // Sidebar state
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>('explorer')
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const isMobile = useIsMobile()

  const openSidebar = useCallback((mode: SidebarMode) => {
    setSidebarMode(mode)
    if (isMobile) setMobileSidebarOpen(true)
  }, [isMobile])

  // Sidebar resize
  const [sidebarWidth, setSidebarWidth] = useState(240)
  const isResizingRef = useRef(false)
  const sidebarRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const focusExplorerActivity = useCallback(() => {
    containerRef.current
      ?.querySelector<HTMLButtonElement>('[aria-label="Open explorer sidebar"]')
      ?.focus()
  }, [])

  const handleSidebarMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isResizingRef.current = true
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [])

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizingRef.current || !containerRef.current) return
      const containerRect = containerRef.current.getBoundingClientRect()
      const newWidth = e.clientX - containerRect.left - 48
      const clampedWidth = Math.max(160, Math.min(400, newWidth))
      if (sidebarRef.current) {
        sidebarRef.current.style.width = `${clampedWidth}px`
      }
    }

    const handleMouseUp = () => {
      if (!isResizingRef.current) return
      isResizingRef.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      if (sidebarRef.current) {
        setSidebarWidth(sidebarRef.current.offsetWidth)
      }
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [])

  // Search state – persisted at provider level
  const {
    searchQuery, setSearchQuery, debouncedSearchQuery, setDebouncedSearchQuery,
    replaceQuery, setReplaceQuery, showReplace, setShowReplace,
    fileFilter, setFileFilter, searchOptions, setSearchOptions,
  } = useSearchStateDispatchers(searchState, setSearchState)

  // Indexing state
  const indexingProgress = sharedIndexingProgress
  const isIndexingComplete = sharedIndexingProgress.isComplete
  const indexingPercent = indexingProgress.total > 0
    ? Math.round((indexingProgress.current / indexingProgress.total) * 100)
    : 0

  // Sync selected file path to app-level state for cross-tab awareness
  const { setSelectedFilePath } = useApp()

  // --- Custom Hooks ---

  const {
    openTabs,
    setOpenTabs,
    activeTab,
    activeTabPath,
    setActiveTabPath,
    expandedFolders,
    openFile,
    closeTab,
    toggleFolder,
  } = useFileOperations({
    repo,
    files,
    codeIndex,
    modifiedContents,
    originalContents,
    navigateToFile,
    onNavigateComplete,
    loadFileContent,
    contentAvailability,
    repositorySession,
    isRepositorySessionCurrent,
  })

  const handleExplorerFileSelect = useCallback((file: Parameters<typeof openFile>[0]) => {
    if (isMobile) setMobileSidebarOpen(false)
    void openFile(file)
  }, [isMobile, openFile])

  // Sync activeTabPath to app-level selectedFilePath for Git History tab
  useEffect(() => {
    setSelectedFilePath(activeTabPath)
  }, [activeTabPath, setSelectedFilePath])

  const {
    searchResults,
    unsearchedCount,
    unavailableCount,
    isSearchTruncated,
    searchError,
    searchWarning,
    goToSearchResult,
    highlightedLine,
    setHighlightedLine,
    expandAllMatches,
    setExpandAllMatches,
    visibleResultCount,
    setVisibleResultCount,
    totalMatchCount,
    searchInputRef,
    resultsContainerRef,
  } = useSearch({
    codeIndex,
    isIndexingComplete,
    debouncedSearchQuery,
    searchOptions,
    fileFilter,
    files,
    openFile,
    sidebarMode,
  })

  // Navigate to a specific line after file opens (e.g. from global search overlay)
  const navigateLineTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    if (!navigateToFile) return
    // Both props are cleared as soon as the file opens, so the timer has to outlive them.
    clearTimeout(navigateLineTimerRef.current)
    if (!navigateToLine) return
    navigateLineTimerRef.current = setTimeout(() => {
      setHighlightedLine({ path: navigateToFile, line: navigateToLine })
    }, 150)
  }, [navigateToLine, navigateToFile, setHighlightedLine])
  useEffect(() => () => clearTimeout(navigateLineTimerRef.current), [])

  const {
    confirmReplaceAll,
    setConfirmReplaceAll,
    replaceInFile,
    replaceAllInFile,
    replaceAllInAllFiles,
    revertFile,
  } = useReplace({
    updateCodeIndex,
    setModifiedContents,
    originalContents,
    setOriginalContents,
    getFileContent,
    debouncedSearchQuery,
    searchOptions,
    replaceQuery,
    searchResults,
    setOpenTabs,
    repositorySession,
    isRepositorySessionCurrent,
  })

  const {
    modifiedTabs,
    downloadFile,
    downloadAllModified,
    downloadExplorerFile,
    downloadExplorerFolder,
    downloadFullProject,
  } = useDownloads({
    modifiedContents,
    openTabs,
    codeIndex,
    files,
    getFileContent,
    repo,
  })

  // Symbol extraction for outline sidebar
  const outlineSymbols = useSymbolExtraction(activeTab?.content, activeTab?.language)

  // --- Inline Actions ---
  const lineCount = activeTab?.content ? activeTab.content.split('\n').length : 0
  const symbolRanges = useSymbolRanges(outlineSymbols, lineCount)
  const { result: inlineResult, triggerAction, dismissAction } = useInlineActions(codeIndex, {
    repositorySession,
    isRepositorySessionCurrent,
  })
  const { selectedModel, apiKeys, getValidProviders } = useAPIKeys()
  const hasApiKey = getValidProviders().length > 0 && selectedModel !== null
  const [hoveredSymbolRange, setHoveredSymbolRange] = useState<SymbolRange | null>(null)
  const isPanelOpen = inlineResult !== null

  // Load tours when repo changes
  useEffect(() => {
    if (repo) {
      const repoKey = `${repo.owner}/${repo.name}`
      loadTours(repoKey)
    }
  }, [repo, loadTours])

  // Navigate to current tour stop's file when stop changes
  useEffect(() => {
    if (!isPlaying || !activeTour || activeTour.stops.length === 0) return
    const stop = activeTour.stops[activeStopIndex]
    if (!stop) return
    // Open the file if it's not already the active tab
    if (activeTabPath !== stop.filePath) {
      const fileNode = flattenFiles(files).find(f => f.path === stop.filePath)
      if (fileNode) openFile(fileNode)
    }
  }, [isPlaying, activeTour, activeStopIndex, activeTabPath, openFile, files])

  // Compute highlighted range from active tour stop
  const tourHighlightedRange = useMemo(() => {
    if (!isPlaying || !activeTour || activeTour.stops.length === 0) return null
    const stop = activeTour.stops[activeStopIndex]
    if (!stop || stop.filePath !== activeTabPath) return null
    return { startLine: stop.startLine, endLine: stop.endLine }
  }, [isPlaying, activeTour, activeStopIndex, activeTabPath])

  const handleCreateTour = useCallback((name: string, description: string) => {
    if (!repo) return
    const repoKey = `${repo.owner}/${repo.name}`
    createTour(name, description, repoKey)
  }, [repo, createTour])

  const onLineHover = useCallback(
    (lineNumber: number) => {
      if (symbolRanges.length === 0) {
        setHoveredSymbolRange(null)
        return
      }
      // Find the most specific (innermost) symbol range containing this line
      let best: SymbolRange | null = null
      for (const range of symbolRanges) {
        if (lineNumber >= range.startLine && lineNumber <= range.endLine) {
          if (!best || (range.endLine - range.startLine) < (best.endLine - best.startLine)) {
            best = range
          }
        }
      }
      setHoveredSymbolRange(best)
    },
    [symbolRanges],
  )

  const onLineLeave = useCallback(() => {
    setHoveredSymbolRange(null)
  }, [])

  const onAction = useCallback(
    (type: InlineActionType) => {
      if (!hoveredSymbolRange || !activeTab?.content || !activeTab?.path) return
      const provider = selectedModel?.provider ?? ''
      const model = selectedModel?.id ?? ''
      const key = provider ? (apiKeys[provider as keyof typeof apiKeys]?.key ?? '') : ''
      triggerAction(
        type,
        hoveredSymbolRange,
        activeTab.content,
        activeTab.path,
        activeTab.language ?? '',
        key,
        provider,
        model,
      )
    },
    [hoveredSymbolRange, activeTab, selectedModel, apiKeys, triggerAction],
  )

  // Compute scan results: issue-count-by-file map for tree badges + full issue list for editor
  const [scanLoading, setScanLoading] = useState(false)
  const [issueCountByFile, setIssueCountByFile] = useState<Map<string, FileIssueCounts>>(new Map())
  const [allIssues, setAllIssues] = useState<CodeIssue[]>([])

  useEffect(() => {
    if (codeIndex.totalFiles === 0 || !codebaseAnalysis) {
      queueMicrotask(() => {
        setIssueCountByFile(new Map())
        setAllIssues([])
      })
      return
    }

    let stale = false
    queueMicrotask(() => {
      if (!stale) setScanLoading(true)
    })

    scanInWorker(codeIndex, codebaseAnalysis)
      .then(results => {
        if (stale) return
        const map = new Map<string, FileIssueCounts>()
        for (const issue of results.issues) {
          const existing = map.get(issue.file) ?? { critical: 0, warning: 0, info: 0 }
          existing[issue.severity as keyof FileIssueCounts] += 1
          map.set(issue.file, existing)
        }
        setIssueCountByFile(map)
        setAllIssues(results.issues)
      })
      .catch(err => {
        if (stale) return
        console.warn('[code-browser] Scanner failed during issue analysis', err)
      })
      .finally(() => {
        if (!stale) setScanLoading(false)
      })

    return () => { stale = true }
  }, [codeIndex, codebaseAnalysis])

  // Filter issues for the currently active file (for editor gutter markers)
  const activeFileIssues = useMemo<CodeIssue[]>(() => {
    if (!activeTab?.path || allIssues.length === 0) return []
    return allIssues.filter(issue => issue.file === activeTab.path)
  }, [allIssues, activeTab])

  // Reset inline action panel and hovered symbol when switching files
  useEffect(() => {
    queueMicrotask(() => {
      dismissAction()
      setHoveredSymbolRange(null)
    })
  }, [activeTabPath]) // eslint-disable-line react-hooks/exhaustive-deps

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery)
      setVisibleResultCount(50)
    }, 500)
    return () => clearTimeout(timer)
  }, [searchQuery, setDebouncedSearchQuery, setVisibleResultCount])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl + Shift + F to open search
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'f') {
        e.preventDefault()
        openSidebar('search')
        setTimeout(() => searchInputRef.current?.focus(), 100)
      }
      // Escape to close search or clear
      if (e.key === 'Escape' && sidebarMode === 'search') {
        if (searchQuery) {
          setSearchQuery('')
          setDebouncedSearchQuery('')
        } else if (isMobile) {
          setMobileSidebarOpen(false)
        } else {
          setSidebarMode('explorer')
        }
      }
      // Cmd/Ctrl + H to toggle replace
      if ((e.metaKey || e.ctrlKey) && e.key === 'h') {
        e.preventDefault()
        if (sidebarMode !== 'search') {
          openSidebar('search')
        }
        setShowReplace((prev: boolean) => !prev)
        setTimeout(() => searchInputRef.current?.focus(), 100)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [sidebarMode, searchQuery, setSearchQuery, setDebouncedSearchQuery, setShowReplace, searchInputRef, isMobile, openSidebar])

  if (!repo) {
    return (
      <div className="flex h-full items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4 text-text-muted animate-in fade-in duration-300">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-foreground/4 border border-foreground/6">
            <Code2 className="h-6 w-6 text-text-secondary" />
          </div>
          <div className="flex flex-col items-center gap-1">
            <p className="text-sm font-medium text-text-secondary">No repository connected</p>
            <p className="text-xs text-center max-w-[260px]">Connect a GitHub repository to browse, search, and edit source code</p>
          </div>
        </div>
      </div>
    )
  }
  
  return (
    <CodeBrowserFrame
      ref={containerRef}
      isMobile={isMobile}
      sidebarMode={sidebarMode}
      onModeChange={setSidebarMode}
      mobileSidebarOpen={mobileSidebarOpen}
      onMobileSidebarOpenChange={setMobileSidebarOpen}
      sidebarWidth={sidebarWidth}
      onSidebarWidthChange={setSidebarWidth}
      sidebarRef={sidebarRef}
      onSidebarMouseDown={handleSidebarMouseDown}
      sidebar={
        <>
        {sidebarMode === 'explorer' ? (
          <CodeExplorerSidebar
            files={files}
            expandedFolders={expandedFolders}
            onToggleFolder={toggleFolder}
            onFileSelect={handleExplorerFileSelect}
            onDownloadFile={downloadExplorerFile}
            onDownloadFolder={downloadExplorerFolder}
            onDownloadFullProject={downloadFullProject}
            activeFilePath={activeTabPath}
            codeIndex={codeIndex}
            issueCountByFile={issueCountByFile}
            modifiedTabs={modifiedTabs}
            onDownloadAllModified={downloadAllModified}
            onRevertFile={revertFile}
            onDownloadFile2={downloadFile}
            contentAvailability={contentAvailability}
            contentLoadingStats={contentLoadingStats}
          />
        ) : sidebarMode === 'search' ? (
          <SearchSidebar
            searchInputRef={searchInputRef}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            debouncedSearchQuery={debouncedSearchQuery}
            replaceQuery={replaceQuery}
            setReplaceQuery={setReplaceQuery}
            showReplace={showReplace}
            setShowReplace={(v) => setShowReplace(v)}
            searchOptions={searchOptions}
            setSearchOptions={setSearchOptions}
            fileFilter={fileFilter}
            setFileFilter={setFileFilter}
            isIndexingComplete={isIndexingComplete}
            indexingPercent={indexingPercent}
            resultsContainerRef={resultsContainerRef}
            searchResults={searchResults}
            goToSearchResult={goToSearchResult}
            visibleResultCount={visibleResultCount}
            setVisibleResultCount={setVisibleResultCount}
            totalMatchCount={totalMatchCount}
            confirmReplaceAll={confirmReplaceAll}
            setConfirmReplaceAll={setConfirmReplaceAll}
            replaceInFile={replaceInFile}
            replaceAllInFile={replaceAllInFile}
            replaceAllInAllFiles={replaceAllInAllFiles}
            expandAllMatches={expandAllMatches}
            setExpandAllMatches={setExpandAllMatches}
            unsearchedCount={unsearchedCount}
            unavailableCount={unavailableCount}
            isSearchTruncated={isSearchTruncated}
            searchError={searchError}
            searchWarning={searchWarning}
          />
        ) : sidebarMode === 'outline' ? (
          <SymbolOutline
            symbols={outlineSymbols}
            onSymbolClick={(line) => {
              if (activeTab) {
                setHighlightedLine({ path: activeTab.path, line })
              }
            }}
            activeSymbol={highlightedLine?.path === activeTab?.path ? highlightedLine?.line : undefined}
          />
        ) : sidebarMode === 'tours' ? (
          <TourSidebar
            tours={tours}
            activeTour={activeTour}
            isPlaying={isPlaying}
            onStartTour={startTour}
            onDeleteTour={deleteTour}
            onCreateTour={handleCreateTour}
          />
        ) : null}
        </>
      }
    >
        <CodeTabBar
          openTabs={openTabs}
          activeTabPath={activeTabPath}
          onTabSelect={setActiveTabPath}
          onTabClose={closeTab}
          onRevertFile={revertFile}
          onEmptyFocus={focusExplorerActivity}
        />
        {isPlaying && activeTour && (
          <TourPlayerBar
            tour={activeTour}
            activeStopIndex={activeStopIndex}
            onPrev={prevStop}
            onNext={nextStop}
            onStop={stopTour}
            onGoToStop={goToStop}
          />
        )}
        {activeTab && (
          <CodeBreadcrumb
            path={activeTab.path}
            expandedFolders={expandedFolders}
            onToggleFolder={toggleFolder}
            onSwitchToExplorer={() => openSidebar('explorer')}
          />
        )}
        <div className="flex-1 flex min-h-0">
          <div className="flex-1 overflow-auto min-w-0 flex flex-col">
            <div className="flex-1 min-h-0">
              <CodeEditorContent
                isIndexingComplete={isIndexingComplete}
                indexingPercent={indexingPercent}
                indexingCurrent={indexingProgress.current}
                indexingTotal={indexingProgress.total}
                activeTab={activeTab ? {
                  path: activeTab.path,
                  content: activeTab.content,
                  language: activeTab.language,
                  isLoading: activeTab.isLoading,
                  error: activeTab.error,
                } : null}
                highlightedLine={highlightedLine}
                onHighlightComplete={() => setHighlightedLine(null)}
                searchQuery={debouncedSearchQuery}
                searchOptions={searchOptions}
                sidebarMode={sidebarMode}
                issues={activeFileIssues}
                symbolRanges={symbolRanges}
                onLineHover={onLineHover}
                onLineLeave={onLineLeave}
                hoveredSymbolRange={hoveredSymbolRange}
                onAction={onAction}
                hasApiKey={hasApiKey}
                highlightedRange={tourHighlightedRange}
                contentAvailability={contentAvailability}
              />
            </div>
            {isPlaying && activeTour && activeTour.stops[activeStopIndex] && (
              <TourStopOverlay
                stop={activeTour.stops[activeStopIndex]}
                stopIndex={activeStopIndex}
                totalStops={activeTour.stops.length}
              />
            )}
          </div>
          <InlineActionPanel
            result={inlineResult}
            onClose={dismissAction}
            isOpen={isPanelOpen}
          />
        </div>
    </CodeBrowserFrame>
  )
}
