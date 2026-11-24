import * as React from 'react'

import { parseOtpauth, totpCode, totpRemaining } from '../totp'

type Listener = () => void

const listeners = new Set<Listener>()
let snapshot = Math.floor(Date.now() / 1000) * 1000
let timer: ReturnType<typeof setTimeout> | undefined
let listeningToWindow = false

function currentSecondMs(): number {
  return Math.floor(Date.now() / 1000) * 1000
}

function clearTimer() {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

function notifyIfChanged() {
  const next = currentSecondMs()
  if (next === snapshot) return
  snapshot = next
  for (const listener of listeners) listener()
}

function scheduleNextTick() {
  clearTimer()
  if (listeners.size === 0) return
  if (typeof document !== 'undefined' && document.hidden) return
  const delay = 1000 - (Date.now() % 1000)
  timer = setTimeout(() => {
    timer = undefined
    notifyIfChanged()
    scheduleNextTick()
  }, delay)
}

function onWake() {
  if (typeof document !== 'undefined' && document.hidden) return
  notifyIfChanged()
  scheduleNextTick()
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && document.hidden) {
    clearTimer()
    return
  }
  onWake()
}

function attachWindowListeners() {
  if (listeningToWindow || typeof document === 'undefined') return
  listeningToWindow = true
  document.addEventListener('visibilitychange', onVisibilityChange)
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onWake)
  }
}

function detachWindowListeners() {
  if (!listeningToWindow || typeof document === 'undefined') return
  listeningToWindow = false
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', onWake)
  }
}

function subscribeClock(listener: Listener): () => void {
  const wasEmpty = listeners.size === 0
  listeners.add(listener)
  if (wasEmpty) {
    snapshot = currentSecondMs()
    attachWindowListeners()
    scheduleNextTick()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      clearTimer()
      detachWindowListeners()
    }
  }
}

const subscribeNoop = () => () => {}
const getEmptySnapshot = () => 0

function getClockSnapshot(): number {
  return listeners.size === 0 ? currentSecondMs() : snapshot
}

/**
 * An authenticator item's live code and the seconds it has left. It ticks
 * once a second on a shared wall-clock ticker and makes a new code when the
 * period turns, like an authenticator app. `code` is '' while the first one
 * is being made, and `valid` false when `uri` is not a TOTP secret.
 */
export function useTotp(uri: string | undefined) {
  const totp = React.useMemo(() => (uri ? parseOtpauth(uri) : null), [uri])
  const now = React.useSyncExternalStore(
    totp ? subscribeClock : subscribeNoop,
    totp ? getClockSnapshot : getEmptySnapshot,
    getEmptySnapshot
  )
  const [made, setMade] = React.useState<{ uri: string; code: string } | null>(null)

  const step = totp ? Math.floor(now / 1000 / totp.period) : 0

  React.useEffect(() => {
    if (!totp) return
    let live = true
    void totpCode(totp, step * totp.period * 1000).then(
      (code) => live && setMade({ uri: totp.uri, code }),
      () => live && setMade({ uri: totp.uri, code: '' })
    )
    return () => {
      live = false
    }
  }, [totp, step])

  return {
    // The last code stays until the next is made, so the turn of a period
    // does not flash; another secret's code never shows.
    code: totp && made?.uri === totp.uri ? made.code : '',
    remaining: totp ? totpRemaining(totp.period, now) : 0,
    period: totp?.period ?? 0,
    valid: totp !== null,
  }
}
