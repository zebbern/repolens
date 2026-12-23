import { FileQuestion } from 'lucide-react'
import { LAZY_CONTENT_THRESHOLD_KB } from '@/config/constants'
import type { AnalysisUnavailableReason } from '@/lib/repository'

interface AnalysisUnavailableProps {
  reason: AnalysisUnavailableReason
  /** What the user is missing, as the start of a sentence: "The project overview". */
  feature: string
}

const MESSAGES: Record<AnalysisUnavailableReason, { title: string; explanation: string }> = {
  'on-demand': {
    title: 'Not available for a repository this large',
    explanation: `needs the content of every file. From ${LAZY_CONTENT_THRESHOLD_KB / 1000} MB on, RepoLens loads a file only when it is opened. You can still browse the files and chat about them.`,
  },
  failed: {
    title: 'The analysis failed',
    explanation: 'needs the content of every file, and some could not be read. Reload the page to try again.',
  },
}

/** Shown in place of a view that needs `codebaseAnalysis` when there will not be one. */
export function AnalysisUnavailable({ reason, feature }: AnalysisUnavailableProps) {
  const { title, explanation } = MESSAGES[reason]
  return (
    <div className="flex h-full items-center justify-center p-8 text-center" role="status">
      <div className="flex max-w-sm flex-col items-center gap-3">
        <FileQuestion className="h-8 w-8 text-text-muted" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
        <p className="text-xs leading-relaxed text-text-muted">{feature} {explanation}</p>
      </div>
    </div>
  )
}
