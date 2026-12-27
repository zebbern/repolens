import type { FileUIPart } from 'ai'

export const MAX_IMAGES = 4

/**
 * Longest data URL of one image. `MAX_IMAGES` of them fit in a request beside the
 * largest repository context the chat sends.
 */
export const MAX_IMAGE_DATA_URL_CHARS = 240_000

/** Formats that every provider accepts. */
const SUPPORTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/**
 * Tried in order until the image is small enough. Quality goes before size: code in a 4K
 * screenshot is clearer at 2048 px and quality 0.3 than at 1568 px and 0.7, and at 1024 px
 * similar characters can no longer be told apart. The last three steps are for photos. At 512 px
 * even random noise fits; at 768 px it does not in Chrome, whose GPU scaling smooths less.
 */
const SHRINK_STEPS = [
  { maxEdge: 2048, quality: 0.8 },
  { maxEdge: 2048, quality: 0.5 },
  { maxEdge: 2048, quality: 0.3 },
  { maxEdge: 1568, quality: 0.25 },
  { maxEdge: 1024, quality: 0.6 },
  { maxEdge: 768, quality: 0.5 },
  { maxEdge: 512, quality: 0.5 },
] as const

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The browser cannot read this image'))
    image.src = url
  })
}

function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('The browser cannot convert this image')),
      type,
      quality,
    )
  })
}

async function shrinkImage(image: HTMLImageElement, maxEdge: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The browser cannot convert this image')
  // JPEG has no transparency and would turn it black.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)

  const webp = await encodeCanvas(canvas, 'image/webp', quality)
  // Safari cannot write WebP and returns a PNG instead.
  return webp.type === 'image/webp' ? webp : encodeCanvas(canvas, 'image/jpeg', quality)
}

/** Turn an image file into a message attachment, shrunk and converted if a request could not carry it. */
export async function createImageAttachment(file: File): Promise<FileUIPart> {
  const original = await readAsDataUrl(file)
  if (SUPPORTED_TYPES.has(file.type) && original.length <= MAX_IMAGE_DATA_URL_CHARS) {
    return { type: 'file', mediaType: file.type, filename: file.name, url: original }
  }

  const image = await decodeImage(original)
  for (const { maxEdge, quality } of SHRINK_STEPS) {
    const blob = await shrinkImage(image, maxEdge, quality)
    const url = await readAsDataUrl(blob)
    if (url.length <= MAX_IMAGE_DATA_URL_CHARS) {
      return { type: 'file', mediaType: blob.type, filename: file.name, url }
    }
  }
  throw new Error('The image is too large')
}
