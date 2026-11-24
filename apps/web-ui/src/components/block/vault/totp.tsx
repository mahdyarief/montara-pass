import { cn } from '@montara-pass/shared/cn'
import { usePasteImage } from '@montara-pass/shared/react/use-paste-image'
import { useTotp } from '@montara-pass/shared/react/use-totp'
import { formatTotpCode, parseScannedOtpauth, type Totp } from '@montara-pass/shared/totp'
import { IconCamera, IconPhoto, IconX } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'

/** A code's last seconds, when it is safer to wait for the next one. */
const ENDING_SECONDS = 5

/** The seconds a code has left, as a ring that empties. */
export function Countdown({ remaining, period }: { remaining: number; period: number }) {
  const r = 7
  const length = 2 * Math.PI * r
  const ending = remaining <= ENDING_SECONDS
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-mono text-[11px] tabular-nums',
        ending ? 'text-danger' : 'text-muted-foreground'
      )}
      title={`Changes in ${remaining}s`}
    >
      <svg viewBox="0 0 18 18" className="size-3.5 -rotate-90" aria-hidden>
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeWidth="2"
        />
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - remaining / period)}
          className={cn(
            'motion-reduce:transition-none',
            remaining < period && 'transition-[stroke-dashoffset] duration-1000 ease-linear'
          )}
        />
      </svg>
      <span>{remaining}s</span>
    </span>
  )
}

/**
 * An authenticator item's current code with the seconds it has left. It
 * changes by itself when the period turns. A copy button makes its own
 * code when pressed (currentTotpCode): this one may be a second behind.
 */
export function TotpCode({
  uri,
  className,
  live = false,
}: {
  uri: string | undefined
  className?: string
  live?: boolean
}) {
  const { code, remaining, period, valid } = useTotp(uri)

  if (!valid) return <span className="text-danger">Invalid setup key</span>
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span
        className="font-mono tracking-[0.08em] tabular-nums"
        aria-live={live ? 'polite' : undefined}
      >
        {formatTotpCode(code) || '••• •••'}
      </span>
      <Countdown remaining={remaining} period={period} />
    </span>
  )
}

/**
 * Reads the QR code a site shows when two-step sign-in is turned on: from an
 * image file, an image pasted anywhere on the page, or the camera.
 */
export function TotpScan({
  onScan,
  disabled,
}: {
  onScan: (totp: Totp) => void
  disabled?: boolean
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [camera, setCamera] = useState(false)

  const take = (totp: Totp) => {
    onScan(totp)
    toast('Setup code scanned')
  }

  const fromImage = async (image: Blob) => {
    try {
      const { readQrFromImage } = await import('@montara-pass/shared/qr-scan')
      const text = await readQrFromImage(image)
      const totp = parseScannedOtpauth(text)
      if (totp) take(totp)
      else
        toast.error(
          text === null
            ? 'No QR code was found in that image.'
            : 'That QR code is not an authenticator setup code.'
        )
    } catch {
      toast.error('That image could not be read.')
    }
  }

  // An image pasted while the form is open, as a screenshot usually is.
  usePasteImage(fromImage, !disabled)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => fileRef.current?.click()}
        >
          <IconPhoto />
          Scan QR image
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-pressed={camera}
          onClick={() => setCamera((open) => !open)}
        >
          {camera ? <IconX /> : <IconCamera />}
          {camera ? 'Close camera' : 'Use camera'}
        </Button>
        <span className="text-muted-foreground text-xs">or paste a screenshot of the QR code</span>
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
      </div>
      {camera && (
        <CameraScan
          onText={(text) => {
            // Only an authenticator's code ends the scan: any other QR code
            // in sight is passed over.
            const totp = parseScannedOtpauth(text)
            if (!totp) return
            take(totp)
            setCamera(false)
          }}
          onClose={() => setCamera(false)}
        />
      )}
    </div>
  )
}

/** The camera's picture, read for a QR code a few times a second until one is taken. */
function CameraScan({ onText, onClose }: { onText: (text: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const onTextRef = useRef(onText)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onTextRef.current = onText
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error('Camera access is not available in this browser.')
      onCloseRef.current()
      return
    }

    let stream: MediaStream | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let stopped = false

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (media) => {
        if (stopped) {
          media.getTracks().forEach((track) => track.stop())
          return
        }
        const video = videoRef.current
        if (!video) {
          media.getTracks().forEach((track) => track.stop())
          return
        }
        stream = media
        video.srcObject = media
        await video.play()
        const { readQr } = await import('@montara-pass/shared/qr-scan')
        // Closed while the camera was starting: the cleanup has run already.
        if (stopped) {
          media.getTracks().forEach((track) => track.stop())
          return
        }
        const canvas = document.createElement('canvas')
        timer = setInterval(() => {
          try {
            const text = readQr(video, video.videoWidth, video.videoHeight, canvas)
            if (text) onTextRef.current(text)
          } catch {
            // Ignore transient frame errors so the scan interval keeps running.
          }
        }, 300)
      })
      .catch(() => {
        if (stopped) return
        toast.error('The camera could not be opened.')
        onCloseRef.current()
      })

    return () => {
      stopped = true
      clearInterval(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  return (
    <video
      ref={videoRef}
      muted
      playsInline
      aria-label="Camera, looking for a QR code"
      className="rounded-card bg-muted aspect-video w-full max-w-sm border object-cover"
    />
  )
}
