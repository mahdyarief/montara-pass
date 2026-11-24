import { usePasteImage } from '@montara-pass/shared/react/use-paste-image'
import { useTotp } from '@montara-pass/shared/react/use-totp'
import { formatTotpCode, parseScannedOtpauth, type Totp } from '@montara-pass/shared/totp'
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'

import { ExpandIcon, QrIcon } from './icons'
import { isFullScreen, openFullScreen } from './layout'

/** A code's last seconds, when it is safer to wait for the next one. */
const ENDING_SECONDS = 5

const TotpActiveContext = createContext(true)

/** Suspends live TOTP subscriptions while a view is hidden (e.g. behind Settings). */
export function TotpActiveProvider({ active, children }: { active: boolean; children: ReactNode }) {
  return <TotpActiveContext.Provider value={active}>{children}</TotpActiveContext.Provider>
}

/** The TOTP in the QR code of an image, or null when it holds none. */
export async function totpFromImage(image: Blob): Promise<Totp | null> {
  const { readQrFromImage } = await import('@montara-pass/shared/qr-scan')
  return parseScannedOtpauth(await readQrFromImage(image))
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
  const active = useContext(TotpActiveContext)
  const { code, remaining, period, valid } = useTotp(active ? uri : undefined)

  if (!active) return null
  if (!valid) return <span className="error">Invalid setup key</span>
  return (
    <span className={large ? 'totp totp-large' : 'totp'}>
      <span className="totp-code mono" aria-live={large ? 'polite' : undefined}>
        {formatTotpCode(code) || '••• •••'}
      </span>
      <span
        className={remaining <= ENDING_SECONDS ? 'totp-left totp-ending' : 'totp-left'}
        title={`Changes in ${remaining}s`}
      >
        <Countdown remaining={remaining} period={period} />
        {remaining}s
      </span>
    </span>
  )
}

/** A ring that empties as the code's period runs out, as in the web app. */
function Countdown({ remaining, period }: { remaining: number; period: number }) {
  const r = 7
  const length = 2 * Math.PI * r
  return (
    <svg className="totp-ring" viewBox="0 0 18 18" aria-hidden>
      <circle className="totp-ring-track" cx="9" cy="9" r={r} />
      <circle
        cx="9"
        cy="9"
        r={r}
        strokeDasharray={length}
        strokeDashoffset={period ? length * (1 - remaining / period) : 0}
      />
    </svg>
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

  // An image pasted while the form is open, as a screenshot usually is.
  usePasteImage(fromImage)

  return (
    <div className="totp-scan">
      {isFullScreen ? (
        <>
          <button
            type="button"
            className="secondary small"
            onClick={() => fileRef.current?.click()}
          >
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
        </>
      ) : (
        <>
          <span className="muted">Paste a screenshot of the QR code, or</span>
          <button
            type="button"
            className="secondary small"
            onClick={() => {
              void openFullScreen().then(() => window.close())
            }}
          >
            <ExpandIcon width={14} height={14} />
            Pick image in full screen
          </button>
        </>
      )}
      {message && (
        <p className="muted totp-scan-message" role="status">
          {message}
        </p>
      )}
    </div>
  )
}
