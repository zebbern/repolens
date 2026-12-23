import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const repositoryData = vi.hoisted(() => ({
  repo: {
    fullName: 'owner/repo',
    url: 'https://github.com/owner/repo',
  },
  codeIndex: {
    totalFiles: 10,
    files: new Map(),
  },
  codebaseAnalysis: { files: new Map() } as object | null,
}))

// Mock providers
vi.mock('@/providers', () => ({
  useRepositoryData: () => repositoryData,
  useRepositoryActions: () => ({
    getTabCache: () => undefined,
    setTabCache: () => {},
  }),
}))

vi.mock('@/lib/code/issue-scanner', () => ({
  scanInWorker: vi.fn(() => Promise.resolve({
    issues: [],
    summary: { total: 0, critical: 0, warning: 0, info: 0 },
  })),
}))

vi.mock('@/lib/diagrams/diagram-data', () => ({
  generateProjectSummary: vi.fn(() => ({ data: null })),
}))

const mockDownloadFile = vi.fn<(...args: unknown[]) => void>()
const mockCopyToClipboard = vi.fn<(...args: unknown[]) => Promise<boolean>>().mockResolvedValue(true)
const mockExportToJson = vi.fn<(...args: unknown[]) => string>(() => '{}')
const mockExportToMarkdown = vi.fn<(...args: unknown[]) => string>(() => '# Report')
const mockExportSummaryClipboard = vi.fn<(...args: unknown[]) => string>(() => 'Summary text')
const mockBuildShareableUrl = vi.fn<(...args: unknown[]) => string>(() => 'https://example.com/share')
const mockParseShareableUrl = vi.fn<() => { repoUrl: string } | null>(() => null)

vi.mock('@/lib/export', () => ({
  downloadFile: (...args: unknown[]) => mockDownloadFile(...(args as Parameters<typeof mockDownloadFile>)),
  copyToClipboard: (...args: unknown[]) => mockCopyToClipboard(...(args as Parameters<typeof mockCopyToClipboard>)),
  exportToJson: (...args: unknown[]) => mockExportToJson(...(args as Parameters<typeof mockExportToJson>)),
  exportToMarkdown: (...args: unknown[]) => mockExportToMarkdown(...(args as Parameters<typeof mockExportToMarkdown>)),
  exportSummaryClipboard: (...args: unknown[]) => mockExportSummaryClipboard(...(args as Parameters<typeof mockExportSummaryClipboard>)),
  buildShareableUrl: (...args: unknown[]) => mockBuildShareableUrl(...args),
  parseShareableUrl: () => mockParseShareableUrl(),
  buildRemediationBundle: vi.fn(() => '# AI remediation prompt'),
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

import { scanInWorker } from '@/lib/code/issue-scanner'
import { ExportMenu } from '../export-menu'

describe('ExportMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    repositoryData.codebaseAnalysis = { files: new Map() }
  })

  it('scans a repository that has no analysis, so the report does not look clean', async () => {
    repositoryData.codebaseAnalysis = null
    const user = userEvent.setup()
    render(<ExportMenu />)

    await user.click(screen.getByTitle('Export & Share'))
    await user.click(screen.getByText('Download Markdown'))

    expect(scanInWorker).toHaveBeenCalledWith(repositoryData.codeIndex, null)
    expect(mockExportToMarkdown).toHaveBeenCalledWith(
      repositoryData.repo, repositoryData.codeIndex, null, expect.objectContaining({ issues: [] }), null,
    )
  })

  it('renders the export trigger button', () => {
    render(<ExportMenu />)
    const btn = screen.getByTitle('Export & Share')
    expect(btn).toBeInTheDocument()
  })

  it('enables the trigger button when repo data is available', () => {
    render(<ExportMenu />)
    const btn = screen.getByTitle('Export & Share')
    expect(btn).not.toBeDisabled()
  })

  it('shows dropdown menu on click', async () => {
    const user = userEvent.setup()
    render(<ExportMenu />)

    await user.click(screen.getByTitle('Export & Share'))

    expect(screen.getByText('Download JSON')).toBeInTheDocument()
    expect(screen.getByText('Download Markdown')).toBeInTheDocument()
    expect(screen.getByText('Copy Summary')).toBeInTheDocument()
    expect(screen.getByText('Copy Shareable Link')).toBeInTheDocument()
  })

  it('calls exportToJson and downloadFile when Download JSON is clicked', async () => {
    const user = userEvent.setup()
    render(<ExportMenu />)

    await user.click(screen.getByTitle('Export & Share'))
    await user.click(screen.getByText('Download JSON'))

    expect(mockExportToJson).toHaveBeenCalled()
    expect(mockDownloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        content: '{}',
        mimeType: 'application/json',
      })
    )
  })

  it('calls exportToMarkdown and downloadFile when Download Markdown is clicked', async () => {
    const user = userEvent.setup()
    render(<ExportMenu />)

    await user.click(screen.getByTitle('Export & Share'))
    await user.click(screen.getByText('Download Markdown'))

    expect(mockExportToMarkdown).toHaveBeenCalled()
    expect(mockDownloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        content: '# Report',
        mimeType: 'text/markdown',
      })
    )
  })

  it('calls copyToClipboard when Copy Summary is clicked', async () => {
    const user = userEvent.setup()
    render(<ExportMenu />)

    await user.click(screen.getByTitle('Export & Share'))
    await user.click(screen.getByText('Copy Summary'))

    expect(mockExportSummaryClipboard).toHaveBeenCalled()
    expect(mockCopyToClipboard).toHaveBeenCalledWith('Summary text')
  })

  it('copies the current address, which names the open branch, file or pull request', async () => {
    window.history.replaceState(null, '', '/owner/repo/blob/dev/src/app.ts')
    mockParseShareableUrl.mockReturnValueOnce({ repoUrl: 'https://github.com/owner/repo/blob/dev/src/app.ts' })
    const user = userEvent.setup()
    render(<ExportMenu />)

    await user.click(screen.getByTitle('Export & Share'))
    await user.click(screen.getByText('Copy Shareable Link'))

    expect(mockCopyToClipboard).toHaveBeenCalledWith(`${window.location.origin}/owner/repo/blob/dev/src/app.ts`)
    window.history.replaceState(null, '', '/')
  })

  it('builds a repository link on a page whose address does not name one', async () => {
    const user = userEvent.setup()
    render(<ExportMenu />)

    await user.click(screen.getByTitle('Export & Share'))
    await user.click(screen.getByText('Copy Shareable Link'))

    expect(mockCopyToClipboard).toHaveBeenCalledWith('https://example.com/share')
  })
})


