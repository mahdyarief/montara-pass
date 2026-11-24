import jsQR from 'jsqr'

// Reading a QR code, for an authenticator item: what a site shows when
// two-step sign-in is turned on. Its own module, like auth/totp-qr.ts, so
// the decoder stays out of every screen that does not scan.
// BarcodeDetector would do without it, but Firefox and Chrome on Windows and
// Linux have none.

/** The text of the QR code in an image, video frame or bitmap, or null when it has none. */
export function readQr(source: CanvasImageSource, width: number, height: number): string | null {
  if (!width || !height) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(source, 0, 0, width, height)
  const { data } = context.getImageData(0, 0, width, height)
  return jsQR(data, width, height)?.data ?? null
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
