import { readQrFromImage } from '@montara-pass/shared/qr-scan'
import { useTotp } from '@montara-pass/shared/react/use-totp'
import { formatTotpCode, parseOtpauth, type Totp } from '@montara-pass/shared/totp'
import { useEffect, useRef, useState } from 'react'

import { QrIcon } from './icons'

/** A code's last seconds, when it is safer to wait for the next one. */
const ENDING_SECONDS = 5

/** A scanned QR code's TOTP: only an otpauth:// link counts, never bare text that looks like a key. */
function scanned(text: string | null): Totp | null {
  return text && /^otpauth:\/\//i.test(text.trim()) ? parseOtpauth(text) : null
}

/** The TOTP in the QR code of an image, or null when it holds none. */
export async function totpFromImage(image: Blob): Promise<Totp | null> {
  return scanned(await readQrFromImage(image))
}

/**
 * The TOTP in a QR code on the page of the active tab: what a site shows when
 * two-step sign-in is turned on. The popup was opened on that tab, which is
 * what lets it take the picture.
 */
export async function totpFromActiveTab(): Promise<Totp | null> {
  const shot = await chrome.tabs.captureVisibleTab({ format: 'png' })
  return totpFromImage(await (await fetch(shot)).blob())
}

/**
 * An authenticator item's current code with the seconds it has left. It
 * changes by itself when the period turns. A copy button makes its own
 * code when pressed (currentTotpCode): this one may be a second behind.
 */
export function TotpCode({ uri, large }: { uri: string | undefined; large?: boolean }) {
  const { code, remaining, valid } = useTotp(uri)

  if (!valid) return <span className="error">Invalid setup key</span>
  return (
    <span className={large ? 'totp totp-large' : 'totp'}>
      <span className="totp-code mono" aria-live="polite">
        {formatTotpCode(code) || '••• •••'}
      </span>
      <span
        className={remaining <= ENDING_SECONDS ? 'totp-left totp-ending' : 'totp-left'}
        title={`Changes in ${remaining}s`}
      >
        {remaining}s
      </span>
    </span>
  )
}

/**
 * Reads a setup QR code from an image file, or from an image pasted while
 * the form is open. The popup's own "Scan QR code" reads the page instead.
 */
export function TotpImageScan({ onScan }: { onScan: (totp: Totp) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState('')

  const fromImage = async (image: Blob) => {
    try {
      const totp = await totpFromImage(image)
      if (totp) {
        onScan(totp)
        setMessage('Setup code scanned.')
      } else {
        setMessage('No authenticator QR code was found in that image.')
      }
    } catch {
      setMessage('That image could not be read.')
    }
  }

  const fromImageRef = useRef(fromImage)
  useEffect(() => {
    fromImageRef.current = fromImage
  })

  // An image pasted while the form is open, as a screenshot usually is.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const image = [...(event.clipboardData?.files ?? [])].find((file) =>
        file.type.startsWith('image/')
      )
      if (!image) return
      event.preventDefault()
      void fromImageRef.current(image)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  return (
    <div className="totp-scan">
      <button type="button" className="secondary small" onClick={() => fileRef.current?.click()}>
        <QrIcon width={16} height={16} />
        Scan QR image
      </button>
      <span className="muted">or paste a screenshot of the QR code</span>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void fromImage(file)
        }}
      />
      {message && (
        <p className="muted totp-scan-message" role="status">
          {message}
        </p>
      )}
    </div>
  )
}
