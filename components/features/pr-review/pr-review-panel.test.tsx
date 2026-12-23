import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const github = vi.hoisted(() => ({
  fetchPullsViaProxy: vi.fn(),
  fetchPullRequestViaProxy: vi.fn(),
  fetchPullRequestFilesViaProxy: vi.fn(),
}))

vi.mock('@/lib/github/client', () => github)
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/providers', () => ({
  useRepositoryData: () => ({ repo: { owner: 'owner', name: 'repo' } }),
}))
vi.mock('./pr-header', () => ({
  PRHeader: ({ pr, onBack }: { pr: { number: number }; onBack: () => void }) => (
    <button onClick={onBack}>back from {pr.number}</button>
  ),
}))
vi.mock('./pr-selector', () => ({
  PRSelector: ({ pulls, onSelect }: { pulls: Array<{ number: number }>; onSelect: (pr: { number: number }) => void }) => (
    <div>{pulls.map(pr => <button key={pr.number} onClick={() => onSelect(pr)}>select {pr.number}</button>)}</div>
  ),
}))
vi.mock('./file-navigator', () => ({ FileNavigator: () => null }))
vi.mock('./diff-viewer', () => ({ DiffViewer: () => null }))

import { PRReviewProvider } from '@/providers/pr-review-provider'
import { PRReviewPanel } from './pr-review-panel'

function renderPanel(pullNumber: number | null, onPullNumberChange = vi.fn()) {
  render(<PRReviewProvider><PRReviewPanel pullNumber={pullNumber} onPullNumberChange={onPullNumberChange} /></PRReviewProvider>)
  return onPullNumberChange
}

describe('PRReviewPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    github.fetchPullsViaProxy.mockResolvedValue([{ number: 7 }])
    github.fetchPullRequestViaProxy.mockImplementation(async (_owner, _name, number) => ({ number }))
    github.fetchPullRequestFilesViaProxy.mockResolvedValue([])
  })

  it('opens a linked pull request without loading the list first', async () => {
    renderPanel(42)
    expect(await screen.findByText('back from 42')).toBeInTheDocument()
    expect(github.fetchPullsViaProxy).not.toHaveBeenCalled()
  })

  it('loads the list when leaving a linked pull request', async () => {
    const onPullNumberChange = renderPanel(42)
    await userEvent.click(await screen.findByText('back from 42'))

    expect(await screen.findByText('select 7')).toBeInTheDocument()
    expect(onPullNumberChange).toHaveBeenLastCalledWith(null)
  })

  it('reports the selected pull request and keeps the list when going back', async () => {
    const onPullNumberChange = renderPanel(null)
    await userEvent.click(await screen.findByText('select 7'))
    expect(onPullNumberChange).toHaveBeenLastCalledWith(7)

    await userEvent.click(await screen.findByText('back from 7'))
    await waitFor(() => expect(screen.getByText('select 7')).toBeInTheDocument())
    expect(github.fetchPullsViaProxy).toHaveBeenCalledOnce()
  })
})
