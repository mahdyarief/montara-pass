// Shared by the framed extension pages (inline.html, passkey.html).

// IntersectionObserver v2 (supported in Chromium) detects pointer-transparent
// overlays and visual occlusion across cross-origin frames. On browsers without
// IOv2 (`isVisible` absent or constructor throws), safely falls back to true
// while content.ts enforces its hardened style/geometry/hit-test guard.
interface IOv2Entry extends IntersectionObserverEntry {
  isVisible?: boolean
}

let iov2Supported = false
let iov2Visible = true

export function initFrameVisibilityObserver(): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => {}
  try {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1] as IOv2Entry | undefined
        if (!entry) return
        if (typeof entry.isVisible === 'boolean') {
          iov2Supported = true
          iov2Visible = entry.isIntersecting && entry.intersectionRatio >= 0.95 && entry.isVisible
        }
      },
      {
        threshold: [0, 0.95, 1.0],
        trackVisibility: true,
        delay: 100,
      } as IntersectionObserverInit
    )
    observer.observe(document.documentElement)
    return () => observer.disconnect()
  } catch {
    iov2Supported = false
    iov2Visible = true
    return () => {}
  }
}

export const isFrameVisuallyClear = () => !iov2Supported || iov2Visible
