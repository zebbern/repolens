import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AppProvider } from '@/providers/app-provider'

const onPreviewMount = vi.fn()

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))

vi.mock('@/providers', async () => ({ useApp: (await import('@/providers/app-provider')).useApp }))

vi.mock('@/components/layout/header', () => ({ Header: () => <header>RepoLens</header> }))

vi.mock('@/components/features/preview/preview-panel', () => ({
  PreviewPanel: function PreviewPanel() {
    useEffect(() => { onPreviewMount() }, [])
    return <main>Repository preview</main>
  },
}))

vi.mock('@/components/features/chat/chat-sidebar', () => ({
  ChatSidebar: ({ onCollapse }: { onCollapse?: () => void }) => <button onClick={onCollapse}>Hide chat</button>,
}))

import HomePage from '@/app/page'

describe('HomePage chat sidebar', () => {
  it('keeps the open tab and files when the chat is hidden', async () => {
    render(<AppProvider><HomePage /></AppProvider>)

    await userEvent.click(screen.getByRole('button', { name: 'Hide chat' }))

    expect(screen.queryByRole('button', { name: 'Hide chat' })).not.toBeInTheDocument()
    expect(screen.getByText('Repository preview')).toBeInTheDocument()
    expect(onPreviewMount).toHaveBeenCalledOnce()
  })
})
