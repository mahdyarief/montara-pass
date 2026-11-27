import type { VaultItem } from '@montara-pass/shared/types/vault'

import '../popup/styles.css'
// The Firefox bridge: a framed extension page gets no more than a content
// script there, so its chrome.* calls go through the background script.
import '../inline/firefox'

import { encryptNewItem, type VaultKeys } from '@montara-pass/shared/crypto/vault'
import { errorMessage } from '@montara-pass/shared/string'
import { maskUsername } from '@montara-pass/shared/username'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { createItem, markItemUsed, SignedOutError } from '../lib/api'
import { initFrameVisibilityObserver, isFrameVisuallyClear } from '../lib/frame-visibility'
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

// WebAuthn passkey consent, framed in the page's corner like the save
// prompt. The frame is an extension page the site cannot read or script.

document.documentElement.dataset.view = 'passkey'

const PASSKEY_PREFIX = 'passkey:'
const SETTLE_MS = 300

// The content script hears only the frames it made itself: it sends each a
// token through the frame's own window, and every message carries it back.
// A copy of this page that a site framed is sent none.
const token = new Promise<string>((resolve) => {
  window.addEventListener('message', (e) => {
    const sent: unknown = e.data?.montaraPassFrame
    if (e.source === window.parent && typeof sent === 'string') resolve(sent)
  })
})

interface Page {
  tabId: number
  url: string
}

async function toPage(page: Page, message: object): Promise<unknown> {
  // Frame 0 is the page itself, where the content script runs.
  return chrome.tabs.sendMessage(page.tabId, { ...message, token: await token }, { frameId: 0 })
}

interface PendingCeremony {
  ceremonyId: string
  tabId: number
  url: string
  request: unknown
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
  page,
  finish,
  onWorking,
  onLocked,
}: {
  ceremony: PendingCeremony
  keys: VaultKeys
  request: PasskeyRequest
  rpId: string
  origin: string
  page: Page | null
  finish: (answer?: object) => void
  onWorking: (working: boolean) => void
  onLocked: () => void
}) {
  const { items, error } = useVaultItems(keys, onLocked, { backfillIcons: false })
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
  // A click that lands as the list is drawn was aimed at whatever was there before.
  const shownAt = useRef(Infinity)
  useEffect(() => {
    if (ready) shownAt.current = performance.now()
  }, [ready])

  const confirm = async (click: Event, item?: VaultItem) => {
    if (
      !click.isTrusted ||
      click.timeStamp - shownAt.current < SETTLE_MS ||
      working.current ||
      !isFrameVisuallyClear()
    ) {
      return
    }
    working.current = true
    onWorking(true)

    try {
      // The consent frame must be genuinely on screen for the click to count.
      // Without the page, the frame cannot be checked: it does not count.
      if (!page || (await toPage(page, { type: 'passkey:check' })) !== true) {
        finish({ error: 'NotAllowedError' })
        return
      }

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
        const icon = await fetchIcon(origin, tab.favIconUrl)
        const encrypted = await encryptNewItem(
          keys,
          {
            name: rpId,
            username: request.user?.name,
            url: origin,
            ...(icon !== undefined ? { icon } : {}),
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
    <div className="inline-note stack">
      <p>
        <strong>{creating ? 'Save this passkey?' : 'Sign in with a passkey'}</strong>
        <br />
        <span className="muted">{origin}</span>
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
                  {item.secret!.username ? maskUsername(item.secret!.username) : item.secret!.name}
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
  )
}

function PasskeyWindow() {
  const ceremonyId = useMemo(() => new URLSearchParams(window.location.search).get('id') ?? '', [])
  const [page, setPage] = useState<Page | null>(null)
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
      }
      // The resolve already unmounts this frame through passkey:answer; a
      // stale ceremony answers nothing, so the frame is asked to go too.
      if (page) void toPage(page, { type: 'passkey:close' }).catch(() => undefined)
    },
    [ceremonyId, page]
  )

  useEffect(() => {
    if (!ceremonyId) return
    const storageKey = `${PASSKEY_PREFIX}${ceremonyId}`
    void chrome.storage.session.get(storageKey).then((stored) => {
      setCeremony((stored[storageKey] as PendingCeremony | undefined) ?? null)
    })
  }, [ceremonyId])

  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'passkey:context' }).then(setPage)
  }, [])

  useEffect(() => initFrameVisibilityObserver(), [])

  // The frame is sized by the page, which cannot see inside it.
  useEffect(() => {
    if (!page) return

    const observer = new ResizeObserver(() => {
      const height = Math.ceil(document.body.getBoundingClientRect().height)
      void toPage(page, { type: 'passkey:resize', height }).catch(() => undefined)
    })
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [page])

  const readVault = useCallback(() => {
    void loadVault()
      .then(setKeys)
      .catch(() => setKeys(null))
  }, [])

  useEffect(() => {
    readVault()
    const storageKey = `${PASSKEY_PREFIX}${ceremonyId}`
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      // The ceremony was called off (sign-out, account switch, expiry): go too.
      if (ceremonyId && storageKey in changes && !changes[storageKey].newValue) {
        finish()
        return
      }
      const vaultChange = changes[VAULT_SESSION_KEY]
      if (!vaultChange) return
      const oldVal = vaultChange.oldValue as StoredVaultSession | undefined
      const newVal = vaultChange.newValue as StoredVaultSession | undefined
      if (!newVal || !oldVal || oldVal.sub !== newVal.sub) readVault()
    }
    chrome.storage.session.onChanged.addListener(onChanged)
    return () => chrome.storage.session.onChanged.removeListener(onChanged)
  }, [readVault, ceremonyId, finish])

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
      <div className="inline-note stack">
        <p>
          <strong>
            {request.kind === 'create' ? 'Save this passkey?' : 'Sign in with a passkey'}
          </strong>
          <br />
          <span className="muted">{origin}</span>
        </p>
        <p className="muted">Montara Pass is locked.</p>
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
    )
  }

  return (
    <PasskeyChoice
      ceremony={ceremony}
      keys={keys}
      request={request}
      rpId={rpId}
      origin={origin}
      page={page}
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
