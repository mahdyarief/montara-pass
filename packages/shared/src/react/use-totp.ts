import * as React from 'react'

import { parseOtpauth, totpCode, totpRemaining } from '../totp'

/**
 * An authenticator item's live code and the seconds it has left. It ticks
 * once a second and makes a new code when the period turns, like an
 * authenticator app. `code` is '' while the first one is being made, and
 * `valid` false when `uri` is not a TOTP secret.
 */
export function useTotp(uri: string | undefined) {
  const totp = React.useMemo(() => (uri ? parseOtpauth(uri) : null), [uri])
  const [now, setNow] = React.useState(() => Date.now())
  const [made, setMade] = React.useState<{ uri: string; code: string } | null>(null)

  // ponytail: one timer per code on screen; a shared clock if lists of hundreds ever show codes.
  React.useEffect(() => {
    if (!totp) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [totp])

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
