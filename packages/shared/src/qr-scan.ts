import jsQR from 'jsqr'

// Reading a QR code, for an authenticator item: what a site shows when
// two-step sign-in is turned on. Its own module, like auth/totp-qr.ts, so
// the decoder stays out of every screen that does not scan.
// BarcodeDetector would do without it, but Firefox and Chrome on Windows and
// Linux have none.

const MAX_QR_EDGE = 1600

/** Preventive bounds checked before decoding an untrusted image into a bitmap. */
export const MAX_QR_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_QR_SOURCE_EDGE = 8192
export const MAX_QR_SOURCE_PIXELS = 25_000_000

const HEADER_PROBE_BYTES = 65_536

/**
 * Inspect PNG, GIF, WebP, JPEG, or BMP headers to read image dimensions before
 * asking the browser decoder to allocate a full bitmap. Returns null for
 * unknown or truncated headers.
 */
export function readImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  // PNG: 8-byte signature + IHDR chunk (width @ 16, height @ 20).
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) }
  }

  // GIF87a / GIF89a: width @ 6, height @ 8 (little-endian uint16).
  if (
    bytes.byteLength >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
  }

  // WebP: RIFF....WEBP followed by VP8X, VP8 , or VP8L chunk.
  if (
    bytes.byteLength >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const tag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (tag === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      return { width, height }
    }
    if (tag === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      }
    }
    if (tag === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true)
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
  }

  // JPEG: SOI (FF D8), walk segments until SOF0..SOF15 (excluding DHT/DAC/JPG).
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 1 < bytes.byteLength) {
      while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++
      if (offset >= bytes.byteLength) break
      const marker = bytes[offset++]
      if (marker === 0xd9 || marker === 0xda) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
      if (offset + 2 > bytes.byteLength) break
      const segLen = view.getUint16(offset, false)
      if (segLen < 2 || offset + segLen > bytes.byteLength) break
      const isSOF =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSOF && segLen >= 7) {
        return {
          height: view.getUint16(offset + 3, false),
          width: view.getUint16(offset + 5, false),
        }
      }
      offset += segLen
    }
  }

  // BMP: 'BM' + DIB header.
  if (bytes.byteLength >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const dibSize = view.getUint32(14, true)
    if (dibSize >= 40) {
      return {
        width: Math.abs(view.getInt32(18, true)),
        height: Math.abs(view.getInt32(22, true)),
      }
    }
    if (dibSize === 12) {
      return { width: view.getUint16(18, true), height: view.getUint16(20, true) }
    }
  }

  return null
}

function dimensionsAllowed(width: number, height: number): boolean {
  return (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0 &&
    width <= MAX_QR_SOURCE_EDGE &&
    height <= MAX_QR_SOURCE_EDGE &&
    width * height <= MAX_QR_SOURCE_PIXELS
  )
}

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
  if (!image || image.size <= 0 || image.size > MAX_QR_IMAGE_BYTES) return null
  const header = new Uint8Array(await image.slice(0, HEADER_PROBE_BYTES).arrayBuffer())
  const dims = readImageDimensions(header)
  if (dims && !dimensionsAllowed(dims.width, dims.height)) return null

  const bitmap = await createImageBitmap(image)
  try {
    return readQr(bitmap, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
}
