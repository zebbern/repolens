"use client"

import { useMemo } from 'react'
import { BarChart3, Info, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { estimateHours } from '@/lib/git-history'
import type { GitHubCommit } from '@/types/repository'
import { InsightsPulseCards } from './insights-pulse-cards'
import { InsightsHoursChart } from './insights-hours-chart'
import { InsightsPunchcard } from './insights-punchcard'
import { InsightsAuthorChart } from './insights-author-chart'

interface InsightsViewProps {
  commits: GitHubCommit[]
  /** Whether the repository has commits that are not in `commits` */
  hasMore: boolean
  isLoading: boolean
  onLoadMore: () => void
}

export function InsightsView({ commits, hasMore, isLoading, onLoadMore }: InsightsViewProps) {
  const estimates = useMemo(() => estimateHours(commits), [commits])

  const coverage = hasMore && (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <Info className="h-3 w-3 shrink-0" />
      <span>Based on the {commits.length} most recent commits</span>
      <Button variant="outline" size="sm" className="h-7 text-xs" disabled={isLoading} onClick={onLoadMore}>
        {isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
        Load more
      </Button>
    </div>
  )

  if (estimates.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <BarChart3 className="h-10 w-10 text-muted-foreground/50" />
        <p className="text-sm text-muted-foreground">
          Not enough commit data to generate insights
        </p>
        {coverage}
      </div>
    )
  }

  return (
    <div className="h-full space-y-6 overflow-y-auto p-4">
      {coverage}
      <InsightsPulseCards estimates={estimates} />
      <InsightsHoursChart estimates={estimates} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <InsightsPunchcard estimates={estimates} />
        <InsightsAuthorChart estimates={estimates} />
      </div>
    </div>
  )
}
