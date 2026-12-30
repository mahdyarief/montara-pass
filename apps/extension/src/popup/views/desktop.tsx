import { useEffect, useState } from 'react'

import { getUserKeys } from '../../lib/api'
import { currentTokenSub } from '../../lib/session'

interface Status {
  state: string
  code?: string
}

export default function Desktop() {
  const [status, setStatus] = useState<Status>({ state: 'off' })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const read = () =>
      void chrome.storage.session
        .get('desktopStatus')
        .then(({ desktopStatus }) =>
          setStatus((desktopStatus as Status | undefined) ?? { state: 'off' })
        )
    const update = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.desktopStatus) read()
    }
    chrome.storage.session.onChanged.addListener(update)
    read()
    return () => chrome.storage.session.onChanged.removeListener(update)
  }, [])
  const connected = status.state === 'pending' || status.state === 'ready'
  async function toggle() {
    setBusy(true)
    try {
      if (connected) await chrome.runtime.sendMessage({ type: 'desktop:disconnect' })
      else {
        if (!(await chrome.permissions.request({ permissions: ['nativeMessaging'] }))) return
        const sub = await currentTokenSub()
        const keys = sub ? await getUserKeys() : null
        if (sub && !keys) throw new Error('Missing keys')
        await chrome.runtime.sendMessage({ type: 'desktop:connect', key: keys?.public_key, sub })
      }
    } catch {
      setStatus({ state: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="set-row">
      <span className="set-text">
        Desktop agent
        <span className="muted">
          {status.state === 'ready'
            ? 'Paired · unlock from a signed-in profile · ' + status.code
            : status.state === 'pending'
              ? 'Enter ' +
                status.code +
                ' in the agent within 2 minutes. Approval persists and shares your session and vault.'
              : status.state === 'error'
                ? 'Check your login and that the desktop agent is installed and running.'
                : 'Pair this profile to share sign-in and unlocked vault keys. Only approve trusted profiles.'}
        </span>
      </span>
      <button type="button" className="link" disabled={busy} onClick={() => void toggle()}>
        {connected ? 'Disconnect' : 'Connect'}
      </button>
    </div>
  )
}
