export type { LoadingStage, SearchState, ContentAvailability, AnalysisUnavailableReason, ContentLoadingStats } from './repo-state'
export { DEFAULT_SEARCH_STATE, DEFAULT_CONTENT_LOADING_STATS } from './repo-state'

export type { IndexingProgress } from './indexing-state'
export { DEFAULT_INDEXING_PROGRESS } from './indexing-state'

export {
  COVERAGE_SAMPLE_LIMIT,
  PARTIAL_COVERAGE_NOTICE,
  createRepositoryCoverage,
  updateRepositoryCoverage,
  isCoverageComplete,
  coverageNotice,
} from './coverage'
