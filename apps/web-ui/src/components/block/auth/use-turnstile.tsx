import { useCallback, useEffect, useRef, useState } from 'react'

import { env } from '@/config/env'

type Turnstile = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string
  reset: (id: string) => void
  remove: (id: string) => void
}

declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

let script: Promise<Turnstile> | undefined

// One script tag for the whole app, however many forms mount.
function loadTurnstile(): Promise<Turnstile> {
  script ??= new Promise((resolve, reject) => {
    const el = document.createElement('script')
    el.src = SCRIPT_URL
    el.async = true
    el.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('no turnstile'))
    el.onerror = () => {
      script = undefined
      reject(new Error('turnstile blocked'))
    }
    document.head.appendChild(el)
  })
  return script
}

/**
 * Cloudflare Turnstile for a signed-out form that the API guards. Without
 * VITE_TURNSTILE_SITE_KEY it renders nothing and `token` stays undefined.
 * A token is good for one request: call `reset` after a failed one.
 */
export function useTurnstile(action: string) {
  const siteKey = env.VITE_TURNSTILE_SITE_KEY
  const ref = useRef<HTMLDivElement>(null)
  const id = useRef<string | undefined>(undefined)
  const [token, setToken] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!siteKey) return
    let gone = false
    loadTurnstile().then(
      (turnstile) => {
        if (gone || !ref.current) return
        id.current = turnstile.render(ref.current, {
          sitekey: siteKey,
          action,
          size: 'flexible',
          callback: (t: string) => {
            setToken(t)
            setFailed(false)
          },
          'expired-callback': () => setToken(''),
          'error-callback': () => {
            setToken('')
            setFailed(true)
          },
        })
      },
      () => !gone && setFailed(true)
    )
    return () => {
      gone = true
      if (id.current) window.turnstile?.remove(id.current)
      id.current = undefined
    }
  }, [siteKey, action])

  const reset = useCallback(() => {
    setToken('')
    if (id.current) window.turnstile?.reset(id.current)
  }, [])

  return {
    widget: siteKey ? <div ref={ref} className="min-h-[65px]" /> : null,
    token: siteKey ? token : undefined,
    // Set when the widget could not load or solve: blocked by an extension,
    // or offline. Said in the form's error line.
    failed,
    reset,
  }
}
