"use client"

import { useMemo } from "react"
import { Progress } from "@/components/ui/progress"
import { getModelContextWindow } from "@/lib/ai/providers"
import { formatCost, formatTokenCount } from "@/lib/ai/token-cost"

interface TokenUsageFooterProps {
  /** Tokens of the latest model call. */
  contextTokens: number
  /** Estimated USD for the whole chat, or null when a model's price is unknown. */
  cost: number | null
  model: string
  /** Context window the provider reported for the model, in tokens. */
  contextLength?: number
}

export function TokenUsageFooter({ contextTokens, cost, model, contextLength }: TokenUsageFooterProps) {
  const contextWindow = useMemo(() => getModelContextWindow(model, contextLength), [model, contextLength])
  const contextUtilization = useMemo(() => {
    return Math.min((contextTokens / contextWindow) * 100, 100)
  }, [contextTokens, contextWindow])

  if (contextTokens === 0) {
    return (
      <div className="px-3 pb-1 pt-1.5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>No token usage yet</span>
        </div>
      </div>
    )
  }

  const progressColor = contextUtilization >= 85
    ? 'bg-red-500'
    : contextUtilization >= 60
      ? 'bg-amber-500'
      : undefined

  return (
    <div className="px-3 pb-1 pt-1.5 space-y-1">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span title="Context window usage">
          {formatTokenCount(contextTokens)} / {formatTokenCount(contextWindow)} ({Math.round(contextUtilization)}%)
        </span>
        {cost !== null && (
          <span title="Estimated cost of this chat, before cache discounts">~{formatCost(cost)}</span>
        )}
      </div>
      <Progress
        value={contextUtilization}
        max={100}
        aria-label="AI context window usage"
        className="h-1 bg-foreground/6"
        indicatorClassName={progressColor}
      />
    </div>
  )
}
