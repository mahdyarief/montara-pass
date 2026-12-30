import { AUTO_LOCK_MINUTES } from '@montara-pass/shared/constants/vault'
import {
  importVaultMaterial,
  type Card,
  type Contact,
  type VaultKeys,
  type VaultMaterial,
} from '@montara-pass/shared/crypto/vault'

import { REDIRECT_RESULT_KEY } from './redirect-sign-in'
import { getTokens } from './storage'

// The unlocked vault keys. A popup lives only while it is open, so the keys
// are kept in chrome.storage.session between openings: it is held in memory,
// never written to disk, cleared when the browser closes, and not readable by
// web pages or content scripts.

/** Keep in sync with src/entrypoints/background.ts. */
export const VAULT_SESSION_KEY = 'vault'
const AUTO_LOCK_ALARM = 'auto-lock'
const AUTO_LOCK_MS = AUTO_LOCK_MINUTES * 60_000

/** What lives in chrome.storage.session under VAULT_SESSION_KEY. */
export interface StoredVaultSession {
  desktop?: boolean
  desktopEpoch?: number
  material: VaultMaterial
  /** Wall-clock deadline (epoch ms) enforced on read, even across device sleep. */
  expiresAt: number
  /** Authenticated JWT `sub` the vault material belongs to. */
  sub: string
}

/** Extract the JWT `sub` claim from an access token without trusting its signature. */
export function jwtSub(token: string | null | undefined): string | null {
  if (!token) return null
  try {
    const parts = token.split('.')
    if (parts.length < 2 || !parts[1]) return null
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const payload = JSON.parse(atob(padded)) as { sub?: unknown }
    return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null
  } catch {
    return null
  }
}

/** The `sub` of the currently stored access token, or null when signed out. */
export async function currentTokenSub(): Promise<string | null> {
  const tokens = await getTokens()
  return jwtSub(tokens?.accessToken)
}

function isStoredVaultSession(value: unknown): value is StoredVaultSession {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<StoredVaultSession>
  return (
    typeof candidate.expiresAt === 'number' &&
    Number.isFinite(candidate.expiresAt) &&
    typeof candidate.sub === 'string' &&
    candidate.sub.length > 0 &&
    typeof candidate.material === 'object' &&
    candidate.material !== null &&
    typeof candidate.material.vaultKey === 'string' &&
    typeof candidate.material.privateKey === 'string' &&
    typeof candidate.material.publicKey === 'string'
  )
}

/**
 * Whether session storage holds a vault bound to a different (or missing) `sub`
 * than the one about to sign in.
 */
export async function hasMismatchedVault(nextSub: string | null): Promise<boolean> {
  const stored = await chrome.storage.session.get(VAULT_SESSION_KEY)
  const raw = stored[VAULT_SESSION_KEY]
  if (raw === undefined) return false
  if (!nextSub || !isStoredVaultSession(raw)) return true
  return raw.sub !== nextSub
}

/** Store the unlocked keys bound to the active account's `sub` and start the auto-lock countdown. */
export async function storeVault(material: VaultMaterial): Promise<void> {
  const sub = await currentTokenSub()
  if (!sub) {
    await lockVault()
    throw new Error('Cannot store vault without an active session.')
  }
  const entry: StoredVaultSession = {
    material,
    expiresAt: Date.now() + AUTO_LOCK_MS,
    sub,
  }
  await chrome.storage.session.set({ [VAULT_SESSION_KEY]: entry })
  await chrome.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: AUTO_LOCK_MINUTES })
}

/**
 * The unlocked keys, or null while the vault is locked, expired, or bound to
 * another account. Does NOT extend the auto-lock timer: passive reads must
 * never keep the vault alive.
 */
export async function loadVault(): Promise<VaultKeys | null> {
  const stored = await chrome.storage.session.get(VAULT_SESSION_KEY)
  const raw = stored[VAULT_SESSION_KEY]
  if (raw === undefined) return null

  if (!isStoredVaultSession(raw) || Date.now() >= raw.expiresAt) {
    await lockVault()
    return null
  }

  const activeSub = await currentTokenSub()
  if (!activeSub || activeSub !== raw.sub) {
    await lockVault()
    return null
  }

  return importVaultMaterial(raw.material)
}

/**
 * Extend the auto-lock deadline after an explicit user-initiated action
 * (popup/full-vault interaction, user-approved autofill or passkey use).
 * Never call from passive page-triggered checks.
 */
export async function touchVault(): Promise<void> {
  const stored = await chrome.storage.session.get(VAULT_SESSION_KEY)
  const raw = stored[VAULT_SESSION_KEY]
  if (raw === undefined) return

  if (!isStoredVaultSession(raw) || Date.now() >= raw.expiresAt) {
    await lockVault()
    return
  }

  const activeSub = await currentTokenSub()
  if (!activeSub || activeSub !== raw.sub) {
    await lockVault()
    return
  }

  const updated: StoredVaultSession = {
    ...raw,
    ...(raw.desktop ? { desktop: false } : {}),
    expiresAt: Date.now() + AUTO_LOCK_MS,
  }
  await chrome.storage.session.set({ [VAULT_SESSION_KEY]: updated })
  await chrome.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: AUTO_LOCK_MINUTES })
}

export async function lockVault(): Promise<void> {
  await chrome.storage.session.remove(VAULT_SESSION_KEY)
  await chrome.alarms.clear(AUTO_LOCK_ALARM)
}

/** A login a page just submitted, held by src/entrypoints/background.ts for the save prompt. */
export interface PendingLogin {
  username: string
  password: string
  /** Origin of the page it was typed into. */
  url: string
}

/** A contact a page just submitted, held the same way: a tab holds one of the three. */
export interface PendingContact {
  contact: Contact
  /** Origin of the page it was typed into. */
  url: string
}

/** A card a page just submitted, held the same way, without its security code. */
export interface PendingCard {
  card: Card
  /** Origin of the page it was typed into. */
  url: string
}

export type Pending = PendingLogin | PendingContact | PendingCard

/**
 * The key a tab's pending login is stored under, and the name of its alarm.
 * Keep both in sync with src/entrypoints/background.ts.
 */
const pendingKey = (tabId: number) => `pending:${tabId}`
const PENDING_TTL_MINUTES = 5

export async function pendingSave(tabId: number): Promise<Pending | null> {
  const stored = await chrome.storage.session.get(pendingKey(tabId))
  return (stored[pendingKey(tabId)] as Pending | undefined) ?? null
}

/** Hold a login for the save prompt, as the background script does. */
export async function storePendingLogin(tabId: number, login: PendingLogin): Promise<void> {
  await chrome.storage.session.set({ [pendingKey(tabId)]: { ...login, at: Date.now() } })
  await chrome.alarms.create(pendingKey(tabId), { delayInMinutes: PENDING_TTL_MINUTES })
}

/**
 * Drop every tab's pending save, and a redirect sign-in's unread end. What a
 * page submitted belongs to whoever was signed in then: another account must
 * not be offered it, nor a signed-out user signed back in.
 */
export async function clearAllPending(): Promise<void> {
  await chrome.storage.session.remove(REDIRECT_RESULT_KEY)
  const keys = Object.keys(await chrome.storage.session.get(null)).filter(
    (key) => key.startsWith('pending:') || key.startsWith('passkey:')
  )
  await chrome.storage.session.remove(keys)
  await Promise.all(keys.map((key) => chrome.alarms.clear(key)))
}

export async function clearPending(tabId: number): Promise<void> {
  await chrome.storage.session.remove(pendingKey(tabId))
  await chrome.alarms.clear(pendingKey(tabId))
}
