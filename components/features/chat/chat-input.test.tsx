import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { createImageAttachment } from '@/lib/ai/image-attachment'
import { ChatInput } from './chat-input'

// Mock the ModelSelector since it depends on APIKeysProvider context
vi.mock('./model-selector', () => ({
  ModelSelector: () => <button data-testid="model-selector">Select model</button>,
}))

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }))
vi.mock('@/lib/ai/image-attachment', () => ({ MAX_IMAGES: 4, createImageAttachment: vi.fn() }))

const attachment = { type: 'file', mediaType: 'image/webp', filename: 'ui.png', url: 'data:image/webp;base64,AA' } as const

function dropFiles(...files: File[]) {
  const form = screen.getByPlaceholderText('Ask about the codebase...').closest('form')!
  fireEvent.drop(form, { dataTransfer: { files } })
}

describe('ChatInput', () => {
  const defaultProps = {
    value: '',
    onChange: vi.fn(),
    onSubmit: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders with default placeholder text', () => {
    render(<ChatInput {...defaultProps} />)

    expect(screen.getByPlaceholderText('Ask about the codebase...')).toBeInTheDocument()
  })

  it('renders with custom placeholder text', () => {
    render(<ChatInput {...defaultProps} placeholder="Custom placeholder" />)

    expect(screen.getByPlaceholderText('Custom placeholder')).toBeInTheDocument()
  })

  it('displays the current value in the textarea', () => {
    render(<ChatInput {...defaultProps} value="Hello world" />)

    expect(screen.getByDisplayValue('Hello world')).toBeInTheDocument()
  })

  it('calls onChange when user types in the textarea', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<ChatInput {...defaultProps} onChange={onChange} />)

    const textarea = screen.getByPlaceholderText('Ask about the codebase...')
    await user.type(textarea, 'x')

    expect(onChange).toHaveBeenCalledWith('x')
  })

  it('calls onSubmit when the form is submitted via submit button', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<ChatInput {...defaultProps} value="test message" onSubmit={onSubmit} />)

    const buttons = screen.getAllByRole('button')
    const submitBtn = buttons.find(btn => btn.getAttribute('type') === 'submit')!
    await user.click(submitBtn)

    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('submits on Enter key (without Shift)', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<ChatInput {...defaultProps} value="test" onSubmit={onSubmit} />)

    const textarea = screen.getByPlaceholderText('Ask about the codebase...')
    await user.click(textarea)
    await user.keyboard('{Enter}')

    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('does NOT submit on Shift+Enter (allows newline)', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<ChatInput {...defaultProps} value="test" onSubmit={onSubmit} />)

    const textarea = screen.getByPlaceholderText('Ask about the codebase...')
    await user.click(textarea)
    await user.keyboard('{Shift>}{Enter}{/Shift}')

    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('disables the submit button when value is empty', () => {
    render(<ChatInput {...defaultProps} value="" />)

    const buttons = screen.getAllByRole('button')
    const submitBtn = buttons.find(btn => btn.getAttribute('type') === 'submit')!
    expect(submitBtn).toBeDisabled()
  })

  it('disables the submit button when value is only whitespace', () => {
    render(<ChatInput {...defaultProps} value="   " />)

    const buttons = screen.getAllByRole('button')
    const submitBtn = buttons.find(btn => btn.getAttribute('type') === 'submit')!
    expect(submitBtn).toBeDisabled()
  })

  it('enables the submit button when value has content', () => {
    render(<ChatInput {...defaultProps} value="hello" />)

    const buttons = screen.getAllByRole('button')
    const submitBtn = buttons.find(btn => btn.getAttribute('type') === 'submit')!
    expect(submitBtn).not.toBeDisabled()
  })

  it('keeps the textarea focusable but read-only when loading', () => {
    render(<ChatInput {...defaultProps} value="hello" isLoading={true} />)

    const textarea = screen.getByPlaceholderText('Ask about the codebase...')
    expect(textarea).toHaveAttribute('readonly')
    expect(textarea).toHaveAttribute('aria-disabled', 'true')

    const buttons = screen.getAllByRole('button')
    const submitBtn = buttons.find(btn => btn.getAttribute('type') === 'submit')!
    expect(submitBtn).toBeDisabled()
  })

  it('keeps the disabled textarea focusable but read-only', () => {
    render(<ChatInput {...defaultProps} value="hello" disabled={true} />)

    const textarea = screen.getByPlaceholderText('Ask about the codebase...')
    expect(textarea).toHaveAttribute('readonly')
    expect(textarea).toHaveAttribute('aria-disabled', 'true')
  })

  it('focuses the textarea for an explicit chat focus request', () => {
    const { rerender } = render(<ChatInput {...defaultProps} disabled focusRequest={0} />)
    const textarea = screen.getByPlaceholderText('Ask about the codebase...')

    rerender(<ChatInput {...defaultProps} disabled focusRequest={1} />)

    expect(textarea).toHaveFocus()
  })

  it('renders the model selector', () => {
    render(<ChatInput {...defaultProps} />)

    expect(screen.getByTestId('model-selector')).toBeInTheDocument()
  })

  it('renders the skillPicker slot when provided', () => {
    render(
      <ChatInput
        {...defaultProps}
        skillPicker={<button data-testid="skill-picker">Skills</button>}
      />,
    )

    expect(screen.getByTestId('skill-picker')).toBeInTheDocument()
  })

  it('does not send a question while its image is still being prepared', async () => {
    let finish = (_: typeof attachment) => {}
    vi.mocked(createImageAttachment).mockReturnValue(new Promise(resolve => { finish = resolve }))
    const onSubmit = vi.fn()
    const onImageAttach = vi.fn()
    render(<ChatInput {...defaultProps} value="What is this?" onSubmit={onSubmit} onImageAttach={onImageAttach} />)

    dropFiles(new File(['x'], 'ui.png', { type: 'image/png' }))
    const send = screen.getByRole('button', { name: 'Send message' })
    await waitFor(() => expect(send).toBeDisabled())
    fireEvent.submit(send.closest('form')!)
    expect(onSubmit).not.toHaveBeenCalled()
    dropFiles(new File(['x'], 'second.png', { type: 'image/png' }))
    expect(toast.info).toHaveBeenCalledWith('Still preparing the previous image')

    finish(attachment)
    await waitFor(() => expect(onImageAttach).toHaveBeenCalledWith([attachment]))
    expect(createImageAttachment).toHaveBeenCalledTimes(1)
    expect(send).toBeEnabled()
  })

  it('attaches the readable images and names the ones it cannot use', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(createImageAttachment)
      .mockRejectedValueOnce(new Error('The browser cannot read this image'))
      .mockResolvedValueOnce(attachment)
    const onImageAttach = vi.fn()
    render(<ChatInput {...defaultProps} onImageAttach={onImageAttach} />)

    const huge = new File(['x'], 'huge.png', { type: 'image/png' })
    Object.defineProperty(huge, 'size', { value: 21 * 1024 * 1024 })
    dropFiles(
      new File(['x'], 'notes.txt', { type: 'text/plain' }),
      huge,
      new File(['x'], 'broken.png', { type: 'image/png' }),
      new File(['x'], 'ui.png', { type: 'image/png' }),
    )

    await waitFor(() => expect(onImageAttach).toHaveBeenCalledWith([attachment]))
    expect(vi.mocked(toast.error).mock.calls.flat()).toEqual([
      '"notes.txt" is not an image',
      '"huge.png" exceeds the 20 MB limit',
      '"broken.png" could not be attached',
    ])
    logged.mockRestore()
  })
})
