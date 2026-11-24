import type { VaultItem } from '@montara-pass/shared/types/vault'

import './firefox'
import '../popup/styles.css'

import { CARD_FIELDS, CONTACT_FIELDS } from '@montara-pass/shared/constants/vault'
import {
  cardEnding,
  cardFields,
  contactFields,
  encryptNewItem,
  toCard,
  toContact,
  type VaultKeys,
} from '@montara-pass/shared/crypto/vault'
import { generatePassword } from '@montara-pass/shared/password'
import { checked, submitForm } from '@montara-pass/shared/react/form'
import { errorMessage } from '@montara-pass/shared/string'
import { maskUsername } from '@montara-pass/shared/username'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { createItem, markItemUsed, SignedOutError } from '../lib/api'
import { fillLogin, fillNewPassword } from '../lib/autofill'
import { fetchIcon } from '../lib/icon'
import { hostOf, originOf } from '../lib/origin'
import {
  SaveDetailsFormSchema,
  SaveLoginFormSchema,
  type SaveDetailsFormDto,
  type SaveLoginFormDto,
} from '../lib/schemas'
import {
  clearPending,
  loadVault,
  pendingSave,
  storePendingLogin,
  touchVault,
  VAULT_SESSION_KEY,
  type Pending,
  type PendingCard,
  type PendingContact,
  type PendingLogin,
  type StoredVaultSession,
} from '../lib/session'
import { fillsSite, matchesSite } from '../lib/site'
import { getSettings, getTokens } from '../lib/storage'
import { lastUsedLabel } from '../lib/usage'
import { ErrorBoundary } from '../popup/error-boundary'
import { useAppForm } from '../popup/form'
import { CloseIcon, ExpandIcon, KeyIcon, RefreshIcon } from '../popup/icons'
import { ItemTile } from '../popup/item-tile'
import { openFullScreen } from '../popup/layout'
import { useVaultItems } from '../popup/use-vault-items'

// The inline menu: an extension page that src/entrypoints/content.ts frames under a login
// field. It lists the logins saved for the page around it and fills the one
// that is picked. Opened as inline.html#save it is the save prompt instead: it
// offers to keep the login, the card or the contact the page just submitted,
// unless the vault has it.
// Opened as inline.html#offer it sits in the corner of a page that asks for a
// login and lists the ones saved for it, without waiting for a field.
// WebAuthn passkey consent runs in its own page-hosted frame (passkey.html),
// mounted the same way this one is.
// Keep the message names in sync with src/entrypoints/content.ts.

document.documentElement.dataset.view = 'inline'

/** What the content script asks for, as inline.html#flag,flag. */
const FLAGS = new Set(window.location.hash.slice(1).split(','))
const SAVE = FLAGS.has('save')
/** The field is choosing a password: a generated one is offered. */
const NEW = FLAGS.has('new')
/**
 * Opened by the focus alone (inline.html#auto): the frame is out of sight
 * until the menu asks to be shown, and goes away when it has no login to offer.
 */
const AUTO = FLAGS.has('auto')
/** The page asks for a login: the ones saved for it are offered in its corner. */
const OFFER = FLAGS.has('offer')
function channelOf() {
  if (SAVE) return 'save'
  if (OFFER) return 'offer'
  return 'inline'
}
/** The content script tells its frames apart by the prefix. */
const CHANNEL = channelOf()

/** The account signed in with last comes first. */
const byLastUsed = (a: VaultItem, b: VaultItem) =>
  (b.last_used_at ?? '').localeCompare(a.last_used_at ?? '')

/** The tab this frame sits in, as the browser reports it. */
interface Page {
  tabId: number
  url: string
}

// A click that lands before the menu can have been read was aimed at
// whatever was on screen a moment earlier.
const SETTLE_MS = 300
const openedAt = performance.now()

// IntersectionObserver v2 (supported in Chromium) detects pointer-transparent
// overlays and visual occlusion across cross-origin frames. On browsers without
// IOv2 (`isVisible` absent or constructor throws), safely falls back to true
// while content.ts enforces its hardened style/geometry/hit-test guard.
interface IOv2Entry extends IntersectionObserverEntry {
  isVisible?: boolean
}

let iov2Supported = false
let iov2Visible = true

function initFrameVisibilityObserver(): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => {}
  try {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1] as IOv2Entry | undefined
        if (!entry) return
        if (typeof entry.isVisible === 'boolean') {
          iov2Supported = true
          iov2Visible = entry.isIntersecting && entry.intersectionRatio >= 0.95 && entry.isVisible
        }
      },
      {
        threshold: [0, 0.95, 1.0],
        trackVisibility: true,
        delay: 100,
      } as IntersectionObserverInit
    )
    observer.observe(document.documentElement)
    return () => observer.disconnect()
  } catch {
    iov2Supported = false
    iov2Visible = true
    return () => {}
  }
}

const isFrameVisuallyClear = () => !iov2Supported || iov2Visible

// The content script hears only the frames it made itself: it sends each a
// token through the frame's own window, and every message carries it back. A
// copy of this page that a site framed is sent none, and so never gets a
// word in. The first one counts: whatever the page posts later is not it.
const token = new Promise<string>((resolve) => {
  window.addEventListener('message', (e) => {
    const sent: unknown = e.data?.montaraPassFrame
    if (e.source === window.parent && typeof sent === 'string') resolve(sent)
  })
})

async function toPage(page: Page, message: object): Promise<unknown> {
  // Frame 0 is the page itself, where the content script runs.
  return chrome.tabs.sendMessage(page.tabId, { ...message, token: await token }, { frameId: 0 })
}

/**
 * Said under a login or a passkey that somebody else shared: it signs in to
 * an account of theirs, which what is typed there then belongs to.
 */
const sharedLabel = (item: VaultItem) => (item.role === 'owner' ? null : 'Shared with you')

/** Drop what the page submitted and take the save prompt away. */
async function dismiss(page: Page): Promise<void> {
  await clearPending(page.tabId)
  await toPage(page, { type: 'save:close' })
}

/** A generated password for the sign-up form the menu sits under. */
function Suggestion({ page }: { page: Page }) {
  const [password, setPassword] = useState(() => generatePassword())

  const use = async (click: Event) => {
    if (!click.isTrusted || click.timeStamp - openedAt < SETTLE_MS) return
    if (!isFrameVisuallyClear()) return

    // The page may have navigated, or hidden the menu, since it was drawn.
    const tab = await chrome.tabs.get(page.tabId)
    const expectedOrigin = originOf(tab.url)
    if (!expectedOrigin || expectedOrigin !== originOf(page.url)) return
    if ((await toPage(page, { type: 'inline:check' })) !== true) return

    void touchVault()
    // Kept for the save prompt before it is filled: a password nobody has
    // seen must not be lost if the form goes out some way that is not noticed.
    // Sending the form replaces this with what it held, username included.
    await storePendingLogin(page.tabId, {
      username: '',
      password,
      url: expectedOrigin,
    })
    await chrome.scripting.executeScript({
      target: { tabId: page.tabId },
      func: fillNewPassword,
      args: [password, expectedOrigin],
    })
    void toPage(page, { type: 'inline:close' })
  }

  return (
    <div className="inline-list">
      <div className="row">
        <button
          className="card"
          aria-label="Use the suggested password"
          onClick={(e) => void use(e.nativeEvent)}
        >
          <span className="tile">
            <KeyIcon />
          </span>
          <span className="item-text">
            <span className="item-name">Suggested password</span>
            <span className="muted mono">{password}</span>
          </span>
        </button>
        <button
          className="icon-button"
          aria-label="Suggest another password"
          title="Suggest another"
          onClick={() => setPassword(generatePassword())}
        >
          <RefreshIcon width={18} height={18} />
        </button>
      </div>
    </div>
  )
}

function Logins({
  page,
  keys,
  suggesting,
  onLocked,
}: {
  page: Page
  keys: VaultKeys
  /** A generated password is on offer above, so the menu has something to show. */
  suggesting: boolean
  onLocked: () => void
}) {
  const { items, error } = useVaultItems(keys, onLocked, { backfillIcons: false })
  const first = useRef<HTMLButtonElement>(null)

  const matches = useMemo(
    () =>
      (items ?? [])
        .filter((item) => item.type === 'login' && fillsSite(item.secret, page.url))
        .sort(byLastUsed),
    [items, page.url]
  )

  // The menu takes the focus only when it was opened from the keyboard, which
  // is when the page hands it over; opened by mouse, typing stays in the field.
  useEffect(() => {
    const focusFirst = () => first.current?.focus()
    if (document.hasFocus()) focusFirst()

    window.addEventListener('focus', focusFirst)
    return () => window.removeEventListener('focus', focusFirst)
  }, [matches])

  useEffect(() => {
    if (!AUTO) return
    if (matches.length > 0) void toPage(page, { type: 'inline:show' })
    else if (!suggesting && (error || items !== null)) void toPage(page, { type: 'inline:quiet' })
  }, [page, matches, items, error, suggesting])

  // In the corner it is shown for a login to pick, and for nothing else.
  const offering = OFFER && matches.length > 0
  const shownAt = useRef(Infinity)
  useEffect(() => {
    if (offering) shownAt.current = performance.now()
    else if (OFFER && (error || items !== null)) void toPage(page, { type: 'offer:close' })
  }, [page, offering, items, error])

  const fill = async (item: VaultItem, click: Event) => {
    // The corner shows up unasked, so it counts from when it had a login to show.
    const since = OFFER ? shownAt.current : openedAt
    if (!click.isTrusted || click.timeStamp - since < SETTLE_MS || !item.secret) return
    if (!isFrameVisuallyClear()) return

    // The page may have navigated, or hidden the menu, since it was drawn.
    const tab = await chrome.tabs.get(page.tabId)
    const expectedOrigin = originOf(tab.url)
    if (!expectedOrigin || !matchesSite(item.secret.url, tab.url)) return
    if ((await toPage(page, { type: `${CHANNEL}:check` })) !== true) return

    void touchVault()
    await chrome.scripting.executeScript({
      target: { tabId: page.tabId },
      func: fillLogin,
      args: [item.secret.username ?? '', item.secret.password ?? '', expectedOrigin],
    })
    // The login is filled either way; an older server has no such route.
    await markItemUsed(item.id).catch(() => undefined)
    void toPage(page, { type: `${CHANNEL}:close` })
  }

  if (OFFER && !offering) return null
  if (suggesting && matches.length === 0) return null
  if (error) return <p className="inline-note error">{error}</p>
  if (items === null) return <p className="inline-note muted">Decrypting…</p>
  if (matches.length === 0) {
    return <p className="inline-note muted">No logins saved for {hostOf(page.url)}.</p>
  }

  return (
    <>
      {OFFER && (
        <header className="inline-head">
          <span>Sign in to {hostOf(page.url)}</span>
          <span className="spacer" />
          <button
            className="icon-button"
            aria-label="Close"
            title="Close"
            onClick={() => void toPage(page, { type: 'offer:close' })}
          >
            <CloseIcon width={18} height={18} />
          </button>
        </header>
      )}
      <div className="inline-list">
        {matches.map((item, index) => (
          <button
            key={item.id}
            className="card"
            ref={index === 0 ? first : undefined}
            // The label replaces what the button shows, so it says the same.
            aria-label={[`Fill ${item.secret!.name}`, sharedLabel(item)].filter(Boolean).join(', ')}
            onClick={(e) => void fill(item, e.nativeEvent)}
          >
            <ItemTile item={item} />
            <span className="item-text">
              <span className="item-name">
                {item.secret!.username ? maskUsername(item.secret!.username) : item.secret!.name}
              </span>
              <span className="muted">
                {sharedLabel(item) ?? lastUsedLabel(item.last_used_at) ?? hostOf(item.secret!.url)}
              </span>
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

/** What both save prompts are told: the page, and whether what it sent ran out. */
interface SaveProps {
  page: Page
  keys: VaultKeys
  /** It runs out after a while, also under an open prompt, which then closes. */
  expired: boolean
  onLocked: () => void
}

/** Offer to save the login the page just submitted. */
function SaveLogin({ page, keys, expired, onLocked, login }: SaveProps & { login: PendingLogin }) {
  const { items, error: loadError } = useVaultItems(keys, onLocked, { backfillIcons: false })
  const [showPassword, setShowPassword] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const shownAt = useRef(Infinity)
  const saving = useRef(false)

  // The username the page sent: it can be put right.
  const defaultValues: SaveLoginFormDto = { username: login.username }

  const form = useAppForm({
    defaultValues,
    validationLogic: checked,
    validators: { onDynamic: SaveLoginFormSchema },
    onSubmit: async ({ value }) => {
      // A second submit while the first is still asking the page: one save.
      if (saving.current) return
      if (!isFrameVisuallyClear()) return
      saving.current = true

      try {
        if ((await toPage(page, { type: 'save:check' })) !== true) return

        void touchVault()
        setError('')
        try {
          // The tab's own icon, when it still shows the site the login is for.
          const tab = await chrome.tabs.get(page.tabId)
          const hint = hostOf(tab.url) === hostOf(login.url) ? tab.favIconUrl : undefined
          const icon = await fetchIcon(login.url, hint)
          const encrypted = await encryptNewItem(
            keys,
            {
              name: hostOf(login.url) ?? login.url,
              username: value.username ?? '',
              password: login.password,
              url: login.url,
              ...(icon !== undefined ? { icon } : {}),
            },
            'login'
          )
          await createItem({ type: 'login', ...encrypted })
          setSaved(true)
          await clearPending(page.tabId)
          setTimeout(() => void toPage(page, { type: 'save:close' }), 1200)
        } catch (err) {
          if (err instanceof SignedOutError) {
            onLocked()
            return
          }
          setError(errorMessage(err, 'Could not save the login'))
        }
      } finally {
        saving.current = false
      }
    },
  })

  // Already in the vault: the same account on this site, or the same password
  // when the page asked for no username. A login that holds only a passkey
  // does not know the account's password.
  const known = useMemo(
    () =>
      (items ?? []).some(
        (item) =>
          item.type === 'login' &&
          matchesSite(item.secret?.url, login.url) &&
          (item.secret?.password === login.password ||
            (login.username !== '' &&
              item.secret?.username === login.username &&
              !!item.secret.password))
      ),
    [items, login]
  )

  const ready = items !== null && !known && !saved
  useEffect(() => {
    if (ready) shownAt.current = performance.now()
  }, [ready])

  useEffect(() => {
    // Saved: the prompt says so, then closes by itself.
    if (saved) return
    // Nothing to ask about. A vault that could not be read is asked again on
    // the next page, so the login is kept for it.
    if (expired || loadError) void toPage(page, { type: 'save:close' })
    else if (known) void dismiss(page)
  }, [expired, loadError, known, saved, page])

  /** A send the user made, once the prompt had been on screen long enough to be read. */
  const meant = ({ isTrusted, timeStamp }: Event) =>
    isTrusted && timeStamp - shownAt.current >= SETTLE_MS

  if (saved) return <p className="inline-note">Saved to Montara Pass.</p>
  if (!ready) return null

  return (
    <form
      className="inline-note stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (meant(e.nativeEvent)) void submitForm(e.currentTarget, form)
      }}
    >
      <p>
        <strong>Save this login?</strong>
        <br />
        <span className="muted">{hostOf(login.url)}</span>
      </p>

      <form.AppField
        name="username"
        children={(field) => <field.TextField label="Username" autoComplete="off" />}
      />

      <label>
        Password
        <div className="row">
          <input type={showPassword ? 'text' : 'password'} value={login.password} readOnly />
          <button type="button" className="link" onClick={() => setShowPassword((v) => !v)}>
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>
      </label>

      {error && <p className="error">{error}</p>}

      <div className="row">
        <form.AppForm>
          <form.SubmitButton label="Save" busyLabel="Saving…" />
        </form.AppForm>
        <button type="button" className="link" onClick={() => void dismiss(page)}>
          Not now
        </button>
      </div>
    </form>
  )
}

/** The name a new contact or card is saved under: the person's, or else what there is. */
function detailsName(pending: PendingContact | PendingCard): string {
  if ('card' in pending) return `Card ${cardEnding(pending.card.number) ?? ''}`.trim()
  const { contact, url } = pending
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ')
  // The vault takes a name of at most 200 characters.
  return (name || contact.email || contact.company || hostOf(url) || url).slice(0, 200)
}

/** Only digits: a card number as the page typed it or as the vault holds it. */
const digitsOf = (value: unknown) => (typeof value === 'string' ? value.replace(/\D/g, '') : '')

/**
 * Offer to save the card or the contact the page just submitted. A card's
 * number is the page's and shows only its last digits; its security code is
 * never taken from the page.
 */
function SaveDetails({
  page,
  keys,
  expired,
  onLocked,
  pending,
}: SaveProps & { pending: PendingContact | PendingCard }) {
  const { items, error: loadError } = useVaultItems(keys, onLocked, { backfillIcons: false })
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const shownAt = useRef(Infinity)
  const saving = useRef(false)

  const card = 'card' in pending ? pending.card : null
  const contact = 'contact' in pending ? pending.contact : null
  const noun = card ? 'card' : 'contact'

  // A card's holder and expiry, which can be put right. Of a contact, only the
  // fields the page sent: the rest can be added in the vault.
  const shown = card
    ? CARD_FIELDS.filter(({ key }) => key === 'cardholder' || key === 'expiry').map(
        ({ key, label }) => ({ path: `card.${key}` as const, label })
      )
    : CONTACT_FIELDS.filter(({ key }) => contact?.[key]).map(({ key, label }) => ({
        path: `contact.${key}` as const,
        label,
      }))
  const defaultValues: SaveDetailsFormDto = {
    name: detailsName(pending),
    contact: contactFields(contact ?? undefined),
    card: cardFields(card ?? undefined),
  }

  const form = useAppForm({
    defaultValues,
    validationLogic: checked,
    validators: { onDynamic: SaveDetailsFormSchema },
    onSubmit: async ({ value }) => {
      // A second submit while the first is still asking the page: one save.
      if (saving.current) return
      if (!isFrameVisuallyClear()) return
      saving.current = true

      try {
        if ((await toPage(page, { type: 'save:check' })) !== true) return

        void touchVault()
        setError('')
        try {
          const itemType = card ? 'card' : 'contact'
          const encrypted = await encryptNewItem(
            keys,
            card
              ? { name: value.name, card: toCard({ ...value.card, number: card.number }) }
              : { name: value.name, contact: toContact(value.contact) },
            itemType
          )
          await createItem({ type: itemType, ...encrypted })
          setSaved(true)
          await clearPending(page.tabId)
          setTimeout(() => void toPage(page, { type: 'save:close' }), 1200)
        } catch (err) {
          if (err instanceof SignedOutError) {
            onLocked()
            return
          }
          setError(errorMessage(err, `Could not save the ${noun}`))
        }
      } finally {
        saving.current = false
      }
    },
  })

  // Already in the vault: a card with the same number, or a contact that
  // holds everything the page sent.
  const known = useMemo(
    () =>
      (items ?? []).some((item) =>
        card
          ? item.type === 'card' && digitsOf(item.secret?.card?.number) === card.number
          : item.type === 'contact' &&
            Object.entries(contact ?? {}).every(
              ([key, value]) => item.secret?.contact?.[key as keyof typeof contact] === value
            )
      ),
    [items, card, contact]
  )

  const ready = items !== null && !known && !saved
  useEffect(() => {
    if (ready) shownAt.current = performance.now()
  }, [ready])

  useEffect(() => {
    // Saved: the prompt says so, then closes by itself.
    if (saved) return
    // Nothing to ask about. A vault that could not be read is asked again on
    // the next page, so what the page sent is kept for it.
    if (expired || loadError) void toPage(page, { type: 'save:close' })
    else if (known) void dismiss(page)
  }, [expired, loadError, known, saved, page])

  if (saved) return <p className="inline-note">Saved to Montara Pass.</p>
  if (!ready) return null

  return (
    <form
      className="inline-note stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const { isTrusted, timeStamp } = e.nativeEvent
        if (isTrusted && timeStamp - shownAt.current >= SETTLE_MS)
          void submitForm(e.currentTarget, form)
      }}
    >
      <p>
        <strong>Save this {noun}?</strong>
        <br />
        <span className="muted">
          {card && `${cardEnding(card.number)} · `}
          {hostOf(pending.url)}
        </span>
      </p>

      <form.AppField
        name="name"
        children={(field) => <field.TextField label="Name" autoComplete="off" />}
      />
      {shown.map(({ path, label }) => (
        <form.AppField
          key={path}
          name={path}
          children={(field) => <field.TextField label={label} autoComplete="off" />}
        />
      ))}

      {error && <p className="error">{error}</p>}

      <div className="row">
        <form.AppForm>
          <form.SubmitButton label="Save" busyLabel="Saving…" />
        </form.AppForm>
        <button type="button" className="link" onClick={() => void dismiss(page)}>
          Not now
        </button>
      </div>
    </form>
  )
}

/** What a pending save is: a card, a contact, or a login. */
function pendingNoun(pending: PendingLogin | PendingContact | PendingCard) {
  if ('card' in pending) return 'card'
  if ('contact' in pending) return 'contact'
  return 'login'
}

function SavePrompt({
  page,
  keys,
  onLocked,
  onUnlock,
}: {
  page: Page
  keys: VaultKeys | null
  onLocked: () => void
  onUnlock: () => void
}) {
  // undefined while it is being read.
  const [pending, setPending] = useState<Pending | null | undefined>(undefined)
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    void pendingSave(page.tabId).then(setPending)

    // Another submission replaces the one shown; none left means it ran out.
    const reread = () =>
      void pendingSave(page.tabId).then((found) => (found ? setPending(found) : setExpired(true)))
    chrome.storage.session.onChanged.addListener(reread)
    return () => chrome.storage.session.onChanged.removeListener(reread)
  }, [page.tabId])

  // Nothing to ask about.
  useEffect(() => {
    if (pending === null) void toPage(page, { type: 'save:close' })
  }, [pending, page])

  if (!pending) return null
  const noun = pendingNoun(pending)

  if (!keys) {
    return (
      <div className="inline-note stack">
        <p className="muted">Unlock Montara Pass to save this {noun}.</p>
        <div className="row">
          <button onClick={onUnlock}>Unlock</button>
          <button className="link" onClick={() => void dismiss(page)}>
            Not now
          </button>
        </div>
      </div>
    )
  }

  const props = { page, keys, expired, onLocked }
  // Remounted for a new submission, so the form starts from what it holds.
  const key = JSON.stringify(pending)
  return 'password' in pending ? (
    <SaveLogin key={key} {...props} login={pending} />
  ) : (
    <SaveDetails key={key} {...props} pending={pending} />
  )
}

function Inline() {
  const [page, setPage] = useState<Page | null>(null)
  // undefined while the session is being read.
  const [keys, setKeys] = useState<VaultKeys | null | undefined>(undefined)
  // Without keys there is either a vault to unlock or nobody signed in.
  const [signedIn, setSignedIn] = useState(true)

  // undefined while the settings are being read.
  const [suggesting, setSuggesting] = useState<boolean | undefined>(NEW ? undefined : false)

  useEffect(() => initFrameVisibilityObserver(), [])

  // Not on Montara Pass itself: the password chosen there is the master
  // password, which the vault it unlocks cannot keep.
  useEffect(() => {
    if (!NEW || !page) return
    void getSettings().then(({ apiUrl, appUrl }) => {
      const origin = originOf(page.url)
      setSuggesting(origin !== null && origin !== originOf(apiUrl) && origin !== originOf(appUrl))
    })
  }, [page])

  useEffect(() => {
    // Opens by itself only with the auto flag, unlocked, on a page it may fill.
    const showsItself = AUTO && page && keys && suggesting
    if (showsItself) void toPage(page, { type: 'inline:show' })
  }, [page, keys, suggesting])

  const readVault = useCallback(() => {
    void loadVault()
      .then(setKeys)
      .catch(() => setKeys(null))
  }, [])

  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'inline:context' }).then(setPage)
    readVault()

    // Unlocking or locking happens in the popup; the menu follows when it does.
    // Ignore unrelated keys or pure expiresAt touches for the same account.
    const onSessionChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      const vaultChange = changes[VAULT_SESSION_KEY]
      if (!vaultChange) return
      const oldVal = vaultChange.oldValue as StoredVaultSession | undefined
      const newVal = vaultChange.newValue as StoredVaultSession | undefined
      if (!newVal || !oldVal || oldVal.sub !== newVal.sub) readVault()
    }
    chrome.storage.session.onChanged.addListener(onSessionChanged)
    return () => chrome.storage.session.onChanged.removeListener(onSessionChanged)
  }, [readVault])

  // The frame is sized by the page, which cannot see inside it.
  useEffect(() => {
    if (!page) return

    const observer = new ResizeObserver(() => {
      const height = Math.ceil(document.body.getBoundingClientRect().height)
      void toPage(page, { type: `${CHANNEL}:resize`, height })
    })
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [page])

  useEffect(() => {
    if (!page) return

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (SAVE) void dismiss(page)
      else if (OFFER) void toPage(page, { type: 'offer:close' })
      else void toPage(page, { type: 'inline:close', refocus: true })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [page])

  // Locked or signed out, the corner has nothing to say and makes room.
  useEffect(() => {
    if (OFFER && page && keys === null) void toPage(page, { type: 'offer:close' })
  }, [page, keys])

  // Locked: Unlock is worth offering to someone who is signed in.
  useEffect(() => {
    if (!AUTO || !page || keys !== null) return
    void getTokens().then((tokens) =>
      toPage(page, { type: tokens ? 'inline:show' : 'inline:quiet' })
    )
  }, [page, keys])

  useEffect(() => {
    if (keys === null) void getTokens().then((tokens) => setSignedIn(!!tokens))
  }, [keys])

  const unlock = async () => {
    try {
      await chrome.action.openPopup()
    } catch {
      // Not every browser lets a page open the popup.
      await openFullScreen()
    }
  }

  if (!page || keys === undefined || suggesting === undefined) return null

  // Locked, the corner has nothing to say: the menu under a field offers Unlock.
  if (OFFER) {
    return keys ? (
      <div className="inline">
        <Logins page={page} keys={keys} suggesting={false} onLocked={() => setKeys(null)} />
      </div>
    ) : null
  }

  if (SAVE) {
    return (
      <SavePrompt
        page={page}
        keys={keys}
        onLocked={() => setKeys(null)}
        onUnlock={() => void unlock()}
      />
    )
  }

  return (
    <div className="inline">
      <header className="inline-head">
        <span>Passwords</span>
        <span className="spacer" />
        <button
          className="icon-button"
          aria-label="Open the vault"
          title="Open the vault"
          onClick={() => void openFullScreen()}
        >
          <ExpandIcon width={18} height={18} />
        </button>
      </header>

      {keys && suggesting && <Suggestion page={page} />}
      {keys ? (
        <Logins page={page} keys={keys} suggesting={suggesting} onLocked={() => setKeys(null)} />
      ) : (
        <div className="inline-note stack">
          <p className="muted">
            {signedIn ? 'Montara Pass is locked.' : 'Sign in to Montara Pass to fill logins here.'}
          </p>
          <button onClick={() => void unlock()}>{signedIn ? 'Unlock' : 'Sign in'}</button>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Inline />
    </ErrorBoundary>
  </StrictMode>
)
