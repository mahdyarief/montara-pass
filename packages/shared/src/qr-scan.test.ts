import { afterEach, describe, expect, test } from 'bun:test'
import { encode } from 'uqr'

import { readQr } from './qr-scan'

const originalDocument = globalThis.document

afterEach(() => {
  globalThis.document = originalDocument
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
})
