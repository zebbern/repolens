import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageAttachment, MAX_IMAGE_DATA_URL_CHARS } from '../image-attachment'

/** Bytes whose data URL is just over the limit. */
const TOO_LARGE = Math.ceil(MAX_IMAGE_DATA_URL_CHARS * 0.75) + 100

const browser = {
  readable: true,
  writesWebp: true,
  /** Encoded size for a canvas of this width at this quality. */
  encodedBytes: (_width: number, _quality: number): number => 1_000,
}
const encoded: Array<{ type: string; quality: number; width: number; height: number }> = []

class FakeImage {
  naturalWidth = 4_096
  naturalHeight = 2_048
  onload = () => {}
  onerror = () => {}
  set src(_url: string) {
    queueMicrotask(() => browser.readable ? this.onload() : this.onerror())
  }
}

function imageFile(type: string, bytes: number): File {
  return new File([new Uint8Array(bytes)], 'screen.png', { type })
}

describe('createImageAttachment', () => {
  beforeEach(() => {
    Object.assign(browser, { readable: true, writesWebp: true, encodedBytes: () => 1_000 })
    encoded.length = 0
    vi.stubGlobal('Image', FakeImage)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done, type, quality) {
      encoded.push({ type: type!, quality: quality!, width: this.width, height: this.height })
      const written = type === 'image/webp' && !browser.writesWebp ? 'image/png' : type
      done(new Blob([new Uint8Array(browser.encodedBytes(this.width, quality!))], { type: written }))
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('keeps a small image as it is', async () => {
    const part = await createImageAttachment(imageFile('image/png', 3))
    expect(part).toEqual({ type: 'file', mediaType: 'image/png', filename: 'screen.png', url: 'data:image/png;base64,AAAA' })
    expect(encoded).toEqual([])
  })

  it('lowers the quality before the size, so text in a screenshot stays readable', async () => {
    browser.encodedBytes = (_width, quality) => quality > 0.3 ? TOO_LARGE : 1_000
    await createImageAttachment(imageFile('image/png', TOO_LARGE))

    expect(encoded.map(({ width, quality }) => [width, quality])).toEqual([[2_048, 0.8], [2_048, 0.5], [2_048, 0.3]])
  })

  it('shrinks a large image only as far as needed', async () => {
    browser.encodedBytes = width => width > 1_100 ? TOO_LARGE : 1_000
    const part = await createImageAttachment(imageFile('image/png', TOO_LARGE))

    expect(part.mediaType).toBe('image/webp')
    expect(part.url.length).toBeLessThanOrEqual(MAX_IMAGE_DATA_URL_CHARS)
    expect(encoded.at(-2)).toMatchObject({ width: 1_568, height: 784 })
    expect(encoded.at(-1)).toMatchObject({ width: 1_024, height: 512 })
  })

  it('keeps shrinking an image that is still too large at 768 px', async () => {
    browser.encodedBytes = width => width > 600 ? TOO_LARGE : 1_000
    await createImageAttachment(imageFile('image/png', TOO_LARGE))
    expect(encoded.at(-1)).toMatchObject({ width: 512, height: 256 })
  })

  it('converts a small image that providers do not accept', async () => {
    expect((await createImageAttachment(imageFile('image/svg+xml', 3))).mediaType).toBe('image/webp')
  })

  it('writes JPEG in a browser that cannot write WebP', async () => {
    browser.writesWebp = false
    expect((await createImageAttachment(imageFile('image/png', TOO_LARGE))).mediaType).toBe('image/jpeg')
  })

  it('fails when the image cannot be read or made small enough', async () => {
    browser.encodedBytes = () => TOO_LARGE
    await expect(createImageAttachment(imageFile('image/png', TOO_LARGE))).rejects.toThrow('too large')
    browser.readable = false
    await expect(createImageAttachment(imageFile('image/heic', 3))).rejects.toThrow('cannot read')
  })
})
