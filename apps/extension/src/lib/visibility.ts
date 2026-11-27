// Zero-dependency visibility and geometry checks for content.ts to detect UI
// redressing (clickjacking) attempts against inline extension frames.

export interface StyleSnapshot {
  opacity: string
  visibility: string
  display?: string
  filter: string
  clipPath: string
  maskImage: string
  webkitMaskImage?: string
  mixBlendMode: string
  transform: string
  scale?: string
  translate?: string
  rotate?: string
  zoom?: string
  pointerEvents?: string
}

export interface RectLike {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface ViewportSize {
  width: number
  height: number
}

const MIN_VISIBLE_WIDTH = 120
const MIN_VISIBLE_HEIGHT = 32
const MIN_VISIBLE_AREA_RATIO = 0.95

/** Whether computed CSS properties on the frame or an ancestor look unredressed. */
export function isStyleUnredressed(style: StyleSnapshot, requirePointerEvents = false): boolean {
  const opacity = Number(style.opacity)
  if (Number.isNaN(opacity) || opacity < 1) return false
  if (style.visibility !== 'visible') return false
  if (style.display === 'none') return false
  if (style.filter && style.filter !== 'none') return false
  if (style.clipPath && style.clipPath !== 'none') return false
  if (style.maskImage && style.maskImage !== 'none') return false
  if (style.webkitMaskImage && style.webkitMaskImage !== 'none') return false
  if (style.mixBlendMode && style.mixBlendMode !== 'normal') return false
  if (style.transform && style.transform !== 'none') return false
  if (style.scale && style.scale !== 'none') return false
  if (style.translate && style.translate !== 'none') return false
  if (style.rotate && style.rotate !== 'none') return false
  if (style.zoom && style.zoom !== 'normal' && style.zoom !== '1' && Number(style.zoom) !== 1) {
    return false
  }
  if (requirePointerEvents && style.pointerEvents === 'none') return false
  return true
}

/** Whether a frame rect is large enough and not clipped off-screen. */
export function isRectUnclipped(rect: RectLike, viewport: ViewportSize): boolean {
  if (rect.width < MIN_VISIBLE_WIDTH || rect.height < MIN_VISIBLE_HEIGHT) return false
  if (viewport.width <= 0 || viewport.height <= 0) return false

  const visibleW = Math.max(0, Math.min(rect.right, viewport.width) - Math.max(rect.left, 0))
  const visibleH = Math.max(0, Math.min(rect.bottom, viewport.height) - Math.max(rect.top, 0))
  const area = rect.width * rect.height
  return area > 0 && (visibleW * visibleH) / area >= MIN_VISIBLE_AREA_RATIO
}

/** Whether two frame rects match within tolerance (no last-moment jump). */
export function isRectStable(
  previous: RectLike | null,
  current: RectLike,
  tolerancePx = 2
): boolean {
  if (!previous) return false
  return (
    Math.abs(previous.left - current.left) <= tolerancePx &&
    Math.abs(previous.top - current.top) <= tolerancePx &&
    Math.abs(previous.width - current.width) <= tolerancePx &&
    Math.abs(previous.height - current.height) <= tolerancePx
  )
}

/** Sample points (center + four inset corners) for hit-testing the frame host. */
export function samplePoints(rect: RectLike, inset = 8): Array<[number, number]> {
  const dx = Math.min(inset, rect.width / 4)
  const dy = Math.min(inset, rect.height / 4)
  return [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + dx, rect.top + dy],
    [rect.right - dx, rect.top + dy],
    [rect.left + dx, rect.bottom - dy],
    [rect.right - dx, rect.bottom - dy],
  ]
}

/**
 * Tracks what the page puts in the top layer (a popover, a modal dialog,
 * fullscreen) after our host was last raised there. Such an element sits above
 * our frames, and with `pointer-events: none` it passes the hit test while it
 * covers them. `inTopLayer` says whether an element is still shown.
 */
// ponytail: sees the light DOM only; a popover opened inside a shadow root sends
// no event to the document. Chromium's IOv2 in the frame covers that case.
export function watchTopLayer(
  doc: EventTarget & { fullscreenElement?: Element | null },
  own: unknown,
  inTopLayer: (el: Element) => boolean
) {
  const above = new Set<Element>()
  const note = (el: Element | null | undefined) => {
    if (el && el !== own) above.add(el)
  }
  doc.addEventListener(
    'beforetoggle',
    (e) => {
      if ((e as Event & { newState?: string }).newState === 'open') note(e.target as Element)
    },
    true
  )
  doc.addEventListener('fullscreenchange', () => note(doc.fullscreenElement), true)

  return {
    /** Our host was just raised: nothing is above it now. */
    clear: () => above.clear(),
    /** Whether something the page opened since may still cover our frames. */
    covered: () => {
      for (const el of above) {
        if (inTopLayer(el)) return true
        above.delete(el)
      }
      return false
    },
  }
}
