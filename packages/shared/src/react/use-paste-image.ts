import * as React from 'react'

/**
 * Listen for pasted images on `window` while enabled (for QR screenshots).
 * Keeps the latest callback in a ref so the listener stays registered once.
 */
export function usePasteImage(
  onImage: (image: File) => void | Promise<void>,
  enabled = true
): void {
  const onImageRef = React.useRef(onImage)
  React.useEffect(() => {
    onImageRef.current = onImage
  })

  React.useEffect(() => {
    if (!enabled) return
    const onPaste = (event: ClipboardEvent) => {
      const image = [...(event.clipboardData?.files ?? [])].find((file) =>
        file.type.startsWith('image/')
      )
      if (!image) return
      event.preventDefault()
      void onImageRef.current(image)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [enabled])
}
