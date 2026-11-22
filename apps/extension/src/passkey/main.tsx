import type { VaultItem } from '@montara-pass/shared/types/vault'

import '../popup/styles.css'

import { encryptNewItem, type VaultKeys } from '@montara-pass/shared/crypto/vault'
import { errorMessage } from '@montara-pass/shared/string'
import { maskUsername } from '@montara-pass/shared/username'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { createItem, markItemUsed, SignedOutError } from '../lib/api'
import { fetchIcon } from '../lib/icon'
import { originOf } from '../lib/origin'
import {
  assertPasskey,
  createPasskey,
  ES256,
  parseRequest,
  rpIdFor,
  type PasskeyRequest,
} from '../lib/passkey'
import { loadVault, touchVault, VAULT_SESSION_KEY, type StoredVaultSession } from '../lib/session'
import { lastUsedLabel } from '../lib/usage'
import { ErrorBoundary } from '../popup/error-boundary'
import { ItemTile } from '../popup/item-tile'
import { openFullScreen } from '../popup/layout'
import { useVaultItems } from '../popup/use-vault-items'

// Trusted top-level extension popup window for WebAuthn passkey consent.
// Rendered outside the untrusted page DOM so no site can occlude, clip,
// mask, or clickjack the user's approval.

document.documentElement.dataset.view = 'passkey'

const PASSKEY_PREFIX = 'passkey:'

interface PendingCeremony {
  ceremonyId: string
  tabId: number
  url: string
  request: unknown
  windowId?: number
  at: number
}

const byLastUsed = (a: VaultItem, b: VaultItem) =>
  (b.last_used_at ?? '').localeCompare(a.last_used_at ?? '')

const sharedLabel = (item: VaultItem) => (item.role === 'owner' ? null : 'Shared with you')

function PasskeyChoice({
  ceremony,
  keys,
  request,
  rpId,
  origin,
  finish,
  onWorking,
  onLocked,
}: {
  ceremony: PendingCeremony
  keys: VaultKeys
  request: PasskeyRequest
  rpId: string
  origin: string
  finish: (answer?: object) => void
  onWorking: (working: boolean) => void
  onLocked: () => void
}) {
  const { items, error } = useVaultItems(keys, onLocked)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const working = useRef(false)
  const creating = request.kind === 'create'

  const matches = useMemo(
    () =>
      (items ?? [])
        .filter((item) => {
          const passkey = item.secret?.passkey
          if (passkey?.rpId !== rpId) return false
          return (
            (!creating && request.ids.length === 0) || request.ids.includes(passkey.credentialId)
          )
        })
        .sort(byLastUsed),
    [items, rpId, creating, request.ids]
  )

  const nothing = !!error || (items !== null && matches.length > 0 === creating)
  useEffect(() => {
    if (nothing) finish()
  }, [nothing, finish])

  const ready = items !== null && !nothing

  const confirm = async (click: Event, item?: VaultItem) => {
    if (!click.isTrusted || working.current) return
    working.current = true
    onWorking(true)

    try {
      // Verify the requesting tab is still on the exact same origin.
      const tab = await chrome.tabs.get(ceremony.tabId)
      if (originOf(tab.url) !== origin) {
        finish({ error: 'NotAllowedError' })
        return
      }

      void touchVault()
      setBusy(true)
      setFailure('')
      const passkey = item?.secret?.passkey
      if (passkey) {
        const credential = await assertPasskey(passkey, request, origin)
        await Promise.race([
          markItemUsed(item.id).catch(() => undefined),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ])
        finish({ credential })
      } else {
        const made = await createPasskey(request, rpId, origin)
        const encrypted = await encryptNewItem(
          keys,
          {
            name: rpId,
            username: request.user?.name,
            url: origin,
            icon: await fetchIcon(origin, tab.favIconUrl),
            passkey: made.passkey,
          },
          'passkey'
        )
        await createItem({ type: 'passkey', ...encrypted })
        finish({ credential: made.credential })
      }
    } catch (err) {
      if (err instanceof SignedOutError) {
        onLocked()
        return
      }
      setFailure(errorMessage(err, 'Could not use the passkey'))
    } finally {
      working.current = false
      onWorking(false)
      setBusy(false)
    }
  }

  if (!ready) {
    return (
      <div className="center muted" role="status">
        Loading passkeys…
      </div>
    )
  }

  const decline = () => finish(request.conditional ? {} : { error: 'NotAllowedError' })

  return (
    <div className="passkey-window stack">
      <header className="inline-head">
        <span>{creating ? 'Save a passkey?' : 'Sign in with a passkey'}</span>
      </header>

      <div className="inline-note stack">
        <p className="muted">
          Site: <strong style={{ color: 'var(--fg)' }}>{origin}</strong>
        </p>

        {creating ? (
          <p>
            {request.user?.name && (
              <>
                <strong>{request.user.name}</strong>
                <br />
              </>
            )}
            <span className="muted">Relying party: {rpId}</span>
          </p>
        ) : (
          <div className="inline-list" style={{ padding: 0 }}>
            {matches.map((item) => (
              <button
                key={item.id}
                className="card"
                disabled={busy}
                aria-label={[
                  `Sign in as ${item.secret!.username || item.secret!.name}`,
                  sharedLabel(item),
                ]
                  .filter(Boolean)
                  .join(', ')}
                onClick={(e) => void confirm(e.nativeEvent, item)}
              >
                <ItemTile item={item} />
                <span className="item-text">
                  <span className="item-name">
                    {item.secret!.username
                      ? maskUsername(item.secret!.username)
                      : item.secret!.name}
                  </span>
                  <span className="muted">
                    {sharedLabel(item) ?? lastUsedLabel(item.last_used_at) ?? rpId}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        {failure && (
          <p className="error" role="alert">
            {failure}
          </p>
        )}

        <div className="row" style={{ flexWrap: 'wrap' }}>
          {creating && (
            <button disabled={busy} onClick={(e) => void confirm(e.nativeEvent)}>
              {busy ? 'Saving…' : 'Save passkey'}
            </button>
          )}
          {!request.conditional && (
            <button className="secondary" disabled={busy} onClick={() => finish()}>
              Use another device
            </button>
          )}
          <button className="link" disabled={busy} onClick={decline}>
            {request.conditional ? 'Not now' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  )
}

function PasskeyWindow() {
  const ceremonyId = useMemo(() => new URLSearchParams(window.location.search).get('id') ?? '', [])
  const [ceremony, setCeremony] = useState<PendingCeremony | null | undefined>(() =>
    ceremonyId ? undefined : null
  )
  const [keys, setKeys] = useState<VaultKeys | null | undefined>(undefined)
  const answered = useRef(false)
  const working = useRef(false)
  const onWorking = useCallback((value: boolean) => {
    working.current = value
  }, [])

  const finish = useCallback(
    (answer: object = {}) => {
      if (answered.current) return
      answered.current = true
      if (ceremonyId) {
        void chrome.runtime
          .sendMessage({ type: 'passkey:resolve', ceremonyId, answer })
          .catch(() => undefined)
          .finally(() => window.close())
      } else {
        window.close()
      }
    },
    [ceremonyId]
  )

  useEffect(() => {
    if (!ceremonyId) return
    const storageKey = `${PASSKEY_PREFIX}${ceremonyId}`
    void chrome.storage.session.get(storageKey).then((stored) => {
      setCeremony((stored[storageKey] as PendingCeremony | undefined) ?? null)
    })
  }, [ceremonyId])

  const readVault = useCallback(() => {
    void loadVault()
      .then(setKeys)
      .catch(() => setKeys(null))
  }, [])

  useEffect(() => {
    readVault()
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      const vaultChange = changes[VAULT_SESSION_KEY]
      if (!vaultChange) return
      const oldVal = vaultChange.oldValue as StoredVaultSession | undefined
      const newVal = vaultChange.newValue as StoredVaultSession | undefined
      if (!newVal || !oldVal || oldVal.sub !== newVal.sub) readVault()
    }
    chrome.storage.session.onChanged.addListener(onChanged)
    return () => chrome.storage.session.onChanged.removeListener(onChanged)
  }, [readVault])

  const request = useMemo(() => (ceremony ? parseRequest(ceremony.request) : null), [ceremony])
  const origin = ceremony ? originOf(ceremony.url) : null
  const rpId = ceremony && request ? rpIdFor(request.rpId, ceremony.url) : null
  const answerable =
    !!request && !!origin && !!rpId && (request.kind === 'get' || request.algs.includes(ES256))
  const quiet =
    ceremony === null ||
    (ceremony !== undefined && (!answerable || (keys === null && request?.conditional)))

  useEffect(() => {
    if (quiet) finish()
  }, [quiet, finish])

  useEffect(() => {
    if (!request) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || working.current) return
      finish(request.conditional ? {} : { error: 'NotAllowedError' })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [request, finish])

  const unlock = async () => {
    await openFullScreen()
  }

  if (ceremony === undefined || keys === undefined) {
    return (
      <p className="center muted" role="status">
        Loading…
      </p>
    )
  }

  if (!ceremony || !request || !origin || !rpId || quiet) return null

  if (!keys) {
    return (
      <div className="passkey-window stack">
        <header className="inline-head">
          <span>{request.kind === 'create' ? 'Save a passkey?' : 'Sign in with a passkey'}</span>
        </header>
        <div className="inline-note stack">
          <p className="muted">
            Unlock Montara Pass to {request.kind === 'create' ? 'save' : 'sign in with'} a passkey
            for <strong style={{ color: 'var(--fg)' }}>{origin}</strong>.
          </p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button onClick={() => void unlock()}>Unlock vault</button>
            <button className="secondary" onClick={() => finish()}>
              Use another device
            </button>
            <button
              className="link"
              onClick={() => finish(request.conditional ? {} : { error: 'NotAllowedError' })}
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <PasskeyChoice
      ceremony={ceremony}
      keys={keys}
      request={request}
      rpId={rpId}
      origin={origin}
      finish={finish}
      onWorking={onWorking}
      onLocked={() => setKeys(null)}
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <PasskeyWindow />
    </ErrorBoundary>
  </StrictMode>
)
