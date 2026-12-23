import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TokenUsageFooter } from './token-usage-footer'

describe('TokenUsageFooter', () => {
  it('shows the context size of the last model call beside the cost of the whole chat', () => {
    render(<TokenUsageFooter contextTokens={50_000} cost={1.234} model="claude-opus-5-5" contextLength={200_000} />)
    expect(screen.getByTitle('Context window usage')).toHaveTextContent('50K / 200K (25%)')
    expect(screen.getByText('~$1.23')).toBeInTheDocument()
  })

  it('leaves out an unknown cost', () => {
    render(<TokenUsageFooter contextTokens={50_000} cost={null} model="acme/unknown-1" contextLength={200_000} />)
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument()
  })

  it('says when nothing was used yet', () => {
    render(<TokenUsageFooter contextTokens={0} cost={0} model="claude-opus-5-5" />)
    expect(screen.getByText('No token usage yet')).toBeInTheDocument()
  })
})
