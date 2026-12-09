import type { FoodPhoto } from '../../nutrition/analyzeFood'

/**
 * Size sent to Claude. The API downscales images past about 1568 px on the long edge or about
 * 1.15 megapixels anyway, so sending more only costs upload time (phone photos are 12 MP).
 */
export const MAX_EDGE = 1568
export const MAX_PIXELS = 1_150_000

/** Output size for an image: within both limits, aspect ratio kept, never upscaled. */
export function targetSize(width: number, height: number): { w: number; h: number } {
  const scale = Math.min(
    1,
    MAX_EDGE / Math.max(width, height),
    Math.sqrt(MAX_PIXELS / (width * height)),
  )
  return { w: Math.max(1, Math.floor(width * scale)), h: Math.max(1, Math.floor(height * scale)) }
}

export class PhotoError extends Error {}

/**
 * Downscale and re-encode a photo as JPEG in the browser. Re-encoding also drops the original
 * file's metadata (EXIF: GPS location, device), so none of it is sent anywhere.
 */
export async function preparePhoto(
  file: Blob,
): Promise<FoodPhoto['image'] & { previewUrl: string }> {
  let bitmap: ImageBitmap
  try {
    // Applies the EXIF rotation so portrait photos aren't sent sideways.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new PhotoError(
      "This browser can't open that image. Try a JPEG or PNG (on iPhone, photos are converted automatically when you pick them here).",
    )
  }
  const { w, h } = targetSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new PhotoError('Could not process the image.')
  // JPEG has no transparency: paint white first so transparent PNGs don't turn black.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new PhotoError('Could not process the image.')
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result))
    fr.onerror = () => reject(new PhotoError('Could not process the image.'))
    fr.readAsDataURL(blob)
  })
  return {
    mediaType: 'image/jpeg',
    base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    previewUrl: dataUrl,
  }
}
