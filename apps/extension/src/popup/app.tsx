import type { Models } from '@montara-pass/shared/api/models'
import type { VaultKeys } from '@montara-pass/shared/crypto/vault'

import { errorMessage } from '@montara-pass/shared/string'
import { clearTotpKeyCache } from '@montara-pass/shared/totp'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { getUserKeys, SignedOutError, signOut } from '../lib/api'
import { safeAppUrl } from '../lib/origin'
import {
  jwtSub,
  loadVault,
  lockVault,
  touchVault,
  VAULT_SESSION_KEY,
  type StoredVaultSession,
} from '../lib/session'
import { getSettings, getTokens, TOKENS_KEY } from '../lib/storage'
import { ErrorBoundary } from './error-boundary'
import { isFullScreen } from './layout'
import { TotpActiveProvider } from './totp'
import SignIn from './views/sign-in'

// Signing in is the first screen and comes with the popup. Every other one is
// fetched when it is shown, so the sign-in screen does not load the vault's
// views, the sidebar, site matching or Argon2id.
const FullVault = lazy(() => import('./views/full-vault'))
const Items = lazy(() => import('./views/items'))
const Settings = lazy(() => import('./views/settings'))
const Unlock = lazy(() => import('./views/unlock'))

/** Throttle user-activity auto-lock extensions inside an open popup/full tab. */
const TOUCH_INTERVAL_MS = 60_000

type Stage =
  | { name: 'loading' }
  | { name: 'error'; message: string; signedIn: boolean }
  | { name: 'signed-out' }
  | { name: 'no-vault'; appUrl: string }
  | { name: 'locked'; userKeys: Models.UserKeys }
  | { name: 'unlocked'; keys: VaultKeys }

/** Works out where the user left off: signed out, locked, or unlocked. */
async function resolveStage(): Promise<Stage> {
  // Whether it got as far as finding the tokens, for an error that comes after.
  let signedIn = false

  try {
    if (!(await getTokens())) return { name: 'signed-out' }
    signedIn = true

    // Still unlocked from a previous opening: no request needed to show the vault.
    const keys = await loadVault()
    if (keys) return { name: 'unlocked', keys }

    const userKeys = await getUserKeys()
    return userKeys
      ? { name: 'locked', userKeys }
      : { name: 'no-vault', appUrl: (await getSettings()).appUrl }
  } catch (error) {
    if (error instanceof SignedOutError) return { name: 'signed-out' }
    return { name: 'error', message: errorMessage(error, String(error)), signedIn }
  }
}

/**
 * The popup is rebuilt from scratch every time it opens, so it starts by
 * working out where the user left off: signed out, locked, or unlocked.
 */
export default function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<Loading />}>
        <Stages />
      </Suspense>
    </ErrorBoundary>
  )
}

/** What the popup shows while it works out the stage or fetches a screen. */
function Loading() {
  return framed(
    <p className="center muted" role="status">
      Loading…
    </p>
  )
}

// In a tab, the popup-sized forms sit in a centered card.
function framed(node: ReactNode) {
  return isFullScreen ? (
    <div className="full-center">
      <div className="full-card">{node}</div>
    </div>
  ) : (
    node
  )
}

function Stages() {
  const [stage, setStage] = useState<Stage>({ name: 'loading' })
  const [showSettings, setShowSettings] = useState(false)
  const vaultRef = useRef<HTMLDivElement>(null)
  const stageNameRef = useRef(stage.name)
  useEffect(() => {
    stageNameRef.current = stage.name
  }, [stage.name])

  // Called from event handlers and storage listeners: show the loading screen
  // (immediately dropping decrypted keys from React state), then re-resolve.
  const boot = useCallback(() => {
    setStage({ name: 'loading' })
    void resolveStage().then(setStage)
  }, [])

  // The initial stage is already 'loading'; state is only set once the async
  // lookup resolves, and dropped if the popup unmounts first.
  useEffect(() => {
    let cancelled = false
    void resolveStage().then((next) => {
      if (!cancelled) setStage(next)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // React immediately when the vault locks/changes or tokens are cleared/switched
  // in another popup, tab, or background auto-lock alarm (critical for full-screen tabs).
  useEffect(() => {
    const onSessionChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      const vaultChange = changes[VAULT_SESSION_KEY]
      if (!vaultChange) return

      const oldVal = vaultChange.oldValue as StoredVaultSession | undefined
      const newVal = vaultChange.newValue as StoredVaultSession | undefined

      if (!newVal) {
        // Vault was locked (auto-lock alarm, manual lock, or session revocation).
        clearTotpKeyCache()
        if (stageNameRef.current === 'unlocked') boot()
        return
      }
      if (oldVal?.sub && newVal.sub !== oldVal.sub) {
        // Different account unlocked in another view.
        clearTotpKeyCache()
        setShowSettings(false)
        boot()
        return
      }
      if (!oldVal && (stageNameRef.current === 'locked' || stageNameRef.current === 'signed-out')) {
        setShowSettings(false)
        // Unlocked in another view while this tab was on the unlock screen.
        boot()
      }
    }

    const onLocalChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      const tokenChange = changes[TOKENS_KEY]
      if (!tokenChange) return

      const oldVal = tokenChange.oldValue as { accessToken?: string } | undefined
      const newVal = tokenChange.newValue as { accessToken?: string } | undefined

      if (!newVal) {
        clearTotpKeyCache()
        setShowSettings(false)
        setStage({ name: 'signed-out' })
        return
      }
      if (jwtSub(oldVal?.accessToken) !== jwtSub(newVal.accessToken)) {
        clearTotpKeyCache()
        setShowSettings(false)
        boot()
      }
    }

    chrome.storage.session.onChanged.addListener(onSessionChanged)
    chrome.storage.local.onChanged.addListener(onLocalChanged)
    return () => {
      chrome.storage.session.onChanged.removeListener(onSessionChanged)
      chrome.storage.local.onChanged.removeListener(onLocalChanged)
    }
  }, [boot])

  // Explicitly extend auto-lock when the user actively uses the popup or
  // full-screen vault tab (never from passive background reads).
  useEffect(() => {
    if (stage.name !== 'unlocked') return

    let lastTouch = Date.now()
    void touchVault()

    const onActivity = () => {
      const now = Date.now()
      if (now - lastTouch < TOUCH_INTERVAL_MS) return
      lastTouch = now
      void touchVault()
    }
    window.addEventListener('pointerdown', onActivity, { passive: true })
    window.addEventListener('keydown', onActivity, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', onActivity)
      window.removeEventListener('keydown', onActivity)
    }
  }, [stage.name])

  // Stable: the vault views reload whenever this callback changes.
  const handleSignedOut = useCallback(() => {
    clearTotpKeyCache()
    setStage({ name: 'signed-out' })
  }, [])

  const handleLock = async () => {
    clearTotpKeyCache()
    await lockVault()
    boot()
  }

  const handleSignOut = async () => {
    clearTotpKeyCache()
    await lockVault()
    await signOut()
    setStage({ name: 'signed-out' })
  }

  let settings: ReactNode = null
  if (showSettings) {
    const leaving = (act: () => Promise<void>) => () => {
      setShowSettings(false)
      void act()
    }
    // Signed in is every stage that got past the tokens, an error after them included.
    const signedIn =
      stage.name === 'error'
        ? stage.signedIn
        : ['no-vault', 'locked', 'unlocked'].includes(stage.name)

    settings = (
      <Settings
        onClose={(saved) => {
          setShowSettings(false)
          // A new server, or a stage that may have moved on outside the
          // extension, is worked out again. An unlocked vault left as it was
          // is shown as it was: focus goes back to its search.
          if (saved || stage.name !== 'unlocked') boot()
          else
            requestAnimationFrame(() =>
              vaultRef.current?.querySelector<HTMLInputElement>('input[type=search]')?.focus()
            )
        }}
        onLock={stage.name === 'unlocked' ? leaving(handleLock) : undefined}
        onSignOut={signedIn ? leaving(handleSignOut) : undefined}
      />
    )
    if (stage.name !== 'unlocked') return settings
  }

  switch (stage.name) {
    case 'loading':
      return <Loading />

    case 'error':
      return framed(
        <div className="center stack">
          <p className="error">{stage.message}</p>
          <button onClick={boot}>Try again</button>
          <button className="link" onClick={() => setShowSettings(true)}>
            Settings
          </button>
        </div>
      )

    case 'signed-out':
      return framed(<SignIn onSignedIn={boot} onSettings={() => setShowSettings(true)} />)

    case 'no-vault': {
      const trustedAppUrl = safeAppUrl(stage.appUrl)
      return framed(
        <div className="center stack">
          <h1>No vault yet</h1>
          <p className="muted">
            Create your vault and its master password in the web app, then come back here.
          </p>
          {trustedAppUrl ? (
            <a className="button" href={trustedAppUrl} target="_blank" rel="noreferrer">
              Open Montara Pass
            </a>
          ) : (
            <button type="button" className="secondary" onClick={() => setShowSettings(true)}>
              Fix web app URL in Server settings
            </button>
          )}
          <button className="link" onClick={() => void handleSignOut()}>
            Sign out
          </button>
        </div>
      )
    }

    case 'locked':
      return framed(
        <Unlock
          onSettings={() => setShowSettings(true)}
          userKeys={stage.userKeys}
          onUnlocked={(keys) => setStage({ name: 'unlocked', keys })}
          onSignOut={() => void handleSignOut()}
        />
      )

    case 'unlocked': {
      const Vault = isFullScreen ? FullVault : Items
      return (
        <>
          {settings}
          {/* Kept, out of sight, while the settings are open: mounted again,
              it would fetch and decrypt the whole vault once more. */}
          <div ref={vaultRef} style={{ display: settings ? 'none' : 'contents' }}>
            <TotpActiveProvider active={!settings}>
              <Vault
                keys={stage.keys}
                onLock={() => void handleLock()}
                onSignOut={() => void handleSignOut()}
                onSignedOut={handleSignedOut}
                onSettings={() => setShowSettings(true)}
              />
            </TotpActiveProvider>
          </div>
        </>
      )
    }
  }
}
