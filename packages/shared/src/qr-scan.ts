import jsQR from 'jsqr'

// Reading a QR code, for an authenticator item: what a site shows when
// two-step sign-in is turned on. Its own module, like auth/totp-qr.ts, so
// the decoder stays out of every screen that does not scan.
// BarcodeDetector would do without it, but Firefox and Chrome on Windows and
// Linux have none.

const MAX_QR_EDGE = 1600

/**
 * The text of the QR code in an image, video frame or bitmap, or null when it
 * has none. Oversized inputs are scaled proportionally and drawn onto a white
 * background so transparent PNG/SVG QR codes decode reliably. Pass `canvas` to
 * reuse one scratch canvas across video frames.
 */
export function readQr(
  source: CanvasImageSource,
  width: number,
  height: number,
  canvas?: HTMLCanvasElement
): string | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null
  }
  const longest = Math.max(width, height)
  const scale = longest > MAX_QR_EDGE ? MAX_QR_EDGE / longest : 1
  const targetWidth = Math.max(1, Math.round(width * scale))
  const targetHeight = Math.max(1, Math.round(height * scale))

  const scratch = canvas ?? document.createElement('canvas')
  if (scratch.width !== targetWidth) scratch.width = targetWidth
  if (scratch.height !== targetHeight) scratch.height = targetHeight

  const context = scratch.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.fillStyle = '#fff'
  context.fillRect(0, 0, targetWidth, targetHeight)
  context.drawImage(source, 0, 0, targetWidth, targetHeight)
  const { data } = context.getImageData(0, 0, targetWidth, targetHeight)
  return jsQR(data, targetWidth, targetHeight)?.data ?? null
}

/** The text of the QR code in an image file, a pasted image or a screenshot. */
export async function readQrFromImage(image: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(image)
  try {
    return readQr(bitmap, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
}
