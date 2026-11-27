import { afterEach, describe, expect, test } from 'bun:test'
import { encode } from 'uqr'

import { MAX_QR_IMAGE_BYTES, readImageDimensions, readQr, readQrFromImage } from './qr-scan'

const originalDocument = globalThis.document
const originalCreateImageBitmap = globalThis.createImageBitmap

afterEach(() => {
  globalThis.document = originalDocument
  globalThis.createImageBitmap = originalCreateImageBitmap
})

function makeQrRgba(text: string, scale = 4, transparentBackground = true) {
  const { data: matrix, size } = encode(text, { border: 4 })
  const width = size * scale
  const height = size * scale
  const rgba = new Uint8ClampedArray(width * height * 4)

  for (let y = 0; y < height; y++) {
    const row = matrix[Math.floor(y / scale)]
    for (let x = 0; x < width; x++) {
      const dark = row[Math.floor(x / scale)]
      const idx = (y * width + x) * 4
      if (dark) {
        rgba[idx] = 0
        rgba[idx + 1] = 0
        rgba[idx + 2] = 0
        rgba[idx + 3] = 255
      } else if (transparentBackground) {
        rgba[idx] = 0
        rgba[idx + 1] = 0
        rgba[idx + 2] = 0
        rgba[idx + 3] = 0
      } else {
        rgba[idx] = 255
        rgba[idx + 1] = 255
        rgba[idx + 2] = 255
        rgba[idx + 3] = 255
      }
    }
  }

  return { rgba, width, height }
}

function makeFakeCanvas(
  sourceRgba?: Uint8ClampedArray,
  sourceWidth?: number,
  sourceHeight?: number
) {
  const ops: string[] = []
  let width = 0
  let height = 0
  let widthSets = 0
  let heightSets = 0
  let buffer = new Uint8ClampedArray(0)

  const context = {
    fillStyle: '',
    fillRect(x: number, y: number, w: number, h: number) {
      ops.push(`fillRect:${this.fillStyle}:${x},${y},${w},${h}`)
      if (this.fillStyle === '#fff' || this.fillStyle === '#ffffff') {
        buffer.fill(255)
      }
    },
    drawImage(_source: unknown, _x: number, _y: number, w: number, h: number) {
      ops.push(`drawImage:${w},${h}`)
      if (!sourceRgba || !sourceWidth || !sourceHeight) return
      for (let y = 0; y < h; y++) {
        const sy = Math.min(sourceHeight - 1, Math.floor((y * sourceHeight) / h))
        for (let x = 0; x < w; x++) {
          const sx = Math.min(sourceWidth - 1, Math.floor((x * sourceWidth) / w))
          const sIdx = (sy * sourceWidth + sx) * 4
          const dIdx = (y * w + x) * 4
          const alpha = sourceRgba[sIdx + 3] / 255
          buffer[dIdx] = Math.round(sourceRgba[sIdx] * alpha + buffer[dIdx] * (1 - alpha))
          buffer[dIdx + 1] = Math.round(
            sourceRgba[sIdx + 1] * alpha + buffer[dIdx + 1] * (1 - alpha)
          )
          buffer[dIdx + 2] = Math.round(
            sourceRgba[sIdx + 2] * alpha + buffer[dIdx + 2] * (1 - alpha)
          )
          buffer[dIdx + 3] = 255
        }
      }
    },
    getImageData(_x: number, _y: number, w: number, h: number) {
      return { data: buffer, width: w, height: h }
    },
  }

  const canvas = {
    get width() {
      return width
    },
    set width(value: number) {
      widthSets++
      width = value
      buffer = new Uint8ClampedArray(Math.max(1, width * height * 4))
    },
    get height() {
      return height
    },
    set height(value: number) {
      heightSets++
      height = value
      buffer = new Uint8ClampedArray(Math.max(1, width * height * 4))
    },
    getContext() {
      return context
    },
    ops,
    counts: () => ({ widthSets, heightSets }),
  }

  return canvas
}

describe('readQr', () => {
  test('rejects non-positive and non-finite dimensions', () => {
    let created = 0
    globalThis.document = {
      createElement: () => {
        created++
        return makeFakeCanvas()
      },
    } as unknown as Document

    const source = {} as CanvasImageSource
    expect(readQr(source, 0, 100)).toBeNull()
    expect(readQr(source, 100, 0)).toBeNull()
    expect(readQr(source, -10, 100)).toBeNull()
    expect(readQr(source, 100, -10)).toBeNull()
    expect(readQr(source, Number.NaN, 100)).toBeNull()
    expect(created).toBe(0)
  })

  test('paints white background before drawImage so transparent QR codes decode', () => {
    const uri = 'otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'
    const qr = makeQrRgba(uri, 4, true)
    const canvas = makeFakeCanvas(qr.rgba, qr.width, qr.height)
    globalThis.document = {
      createElement: () => canvas,
    } as unknown as Document

    const decoded = readQr({} as CanvasImageSource, qr.width, qr.height)
    expect(decoded).toBe(uri)
    expect(canvas.ops[0]).toBe(`fillRect:#fff:0,0,${qr.width},${qr.height}`)
    expect(canvas.ops[1]).toBe(`drawImage:${qr.width},${qr.height}`)
  })

  test('downscales oversized inputs to max edge 1600 and reuses scratch canvas', () => {
    const canvas = makeFakeCanvas()
    let created = 0
    globalThis.document = {
      createElement: () => {
        created++
        return canvas
      },
    } as unknown as Document

    const scratch = canvas as unknown as HTMLCanvasElement
    readQr({} as CanvasImageSource, 4000, 2000, scratch)
    expect(created).toBe(0)
    expect(canvas.width).toBe(1600)
    expect(canvas.height).toBe(800)
    expect(canvas.ops).toEqual(['fillRect:#fff:0,0,1600,800', 'drawImage:1600,800'])
    expect(canvas.counts()).toEqual({ widthSets: 1, heightSets: 1 })

    // Second frame with identical dimensions reuses backing store without resizing.
    readQr({} as CanvasImageSource, 4000, 2000, scratch)
    expect(canvas.counts()).toEqual({ widthSets: 1, heightSets: 1 })
  })

  test('NV-01: readImageDimensions parses PNG/GIF/WebP/JPEG headers and readQrFromImage blocks bombs before createImageBitmap', async () => {
    const makePngHeader = (w: number, h: number) => {
      const buf = new Uint8Array(24)
      buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
      const view = new DataView(buf.buffer)
      view.setUint32(16, w, false)
      view.setUint32(20, h, false)
      return buf
    }
    const makeGifHeader = (w: number, h: number) => {
      const buf = new Uint8Array(10)
      buf.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
      const view = new DataView(buf.buffer)
      view.setUint16(6, w, true)
      view.setUint16(8, h, true)
      return buf
    }
    const makeWebpVp8xHeader = (w: number, h: number) => {
      const buf = new Uint8Array(30)
      buf.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58])
      const wm1 = w - 1
      const hm1 = h - 1
      buf[24] = wm1 & 0xff
      buf[25] = (wm1 >> 8) & 0xff
      buf[26] = (wm1 >> 16) & 0xff
      buf[27] = hm1 & 0xff
      buf[28] = (hm1 >> 8) & 0xff
      buf[29] = (hm1 >> 16) & 0xff
      return buf
    }
    const makeJpegHeader = (w: number, h: number) => {
      const buf = new Uint8Array([
        0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 0, 0, 0, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0,
      ])
      const view = new DataView(buf.buffer)
      view.setUint16(7, h, false)
      view.setUint16(9, w, false)
      return buf
    }

    expect(readImageDimensions(makePngHeader(32768, 32768))).toEqual({
      width: 32768,
      height: 32768,
    })
    expect(readImageDimensions(makeGifHeader(640, 480))).toEqual({ width: 640, height: 480 })
    expect(readImageDimensions(makeWebpVp8xHeader(16384, 16384))).toEqual({
      width: 16384,
      height: 16384,
    })
    expect(readImageDimensions(makeJpegHeader(2000, 1000))).toEqual({ width: 2000, height: 1000 })

    let bitmapCalls = 0
    globalThis.createImageBitmap = (async () => {
      bitmapCalls++
      return { width: 100, height: 100, close() {} } as unknown as ImageBitmap
    }) as typeof createImageBitmap

    // 32768x32768 PNG bomb rejected before createImageBitmap
    expect(await readQrFromImage(new Blob([makePngHeader(32768, 32768)]))).toBeNull()
    // 6000x6000 = 36MP PNG rejected by total pixel cap before createImageBitmap
    expect(await readQrFromImage(new Blob([makePngHeader(6000, 6000)]))).toBeNull()
    // WebP VP8X bomb rejected before createImageBitmap
    expect(await readQrFromImage(new Blob([makeWebpVp8xHeader(16384, 16384)]))).toBeNull()
    // Oversized blob rejected before createImageBitmap
    const oversized = { size: MAX_QR_IMAGE_BYTES + 1 } as Blob
    expect(await readQrFromImage(oversized)).toBeNull()
    expect(bitmapCalls).toBe(0)
  })
})
