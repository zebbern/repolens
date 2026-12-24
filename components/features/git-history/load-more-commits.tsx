"use client"

import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"

interface LoadMoreCommitsProps {
  hasMore: boolean
  isLoading: boolean
  onLoadMore: () => void
}

/** End of a commit list: loads the next page, or says that there is none. */
export function LoadMoreCommits({ hasMore, isLoading, onLoadMore }: LoadMoreCommitsProps) {
  return (
    <div className="flex justify-center py-4">
      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading commits…
        </div>
      ) : hasMore ? (
        <Button variant="outline" size="sm" onClick={onLoadMore}>
          Load more
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">All commits loaded</p>
      )}
    </div>
  )
}
