import { AUTO_LOCK_MINUTES } from '@montara-pass/shared/constants/vault'
import {
  importVaultMaterial,
  type Card,
  type Contact,
  type VaultKeys,
  type VaultMaterial,
} from '@montara-pass/shared/crypto/vault'

import { REDIRECT_RESULT_KEY } from './redirect-sign-in'

// The unlocked vault keys. A popup lives only while it is open, so the keys
// are kept in chrome.storage.session between openings: it is held in memory,
// never written to disk, cleared when the browser closes, and not readable by
// web pages or content scripts.

/** Keep in sync with src/entrypoints/background.ts. */
const VAULT_SESSION_KEY = 'vault'
const AUTO_LOCK_ALARM = 'auto-lock'

/** Store the unlocked keys and (re)start the auto-lock countdown. */
export async function storeVault(material: VaultMaterial): Promise<void> {
  await chrome.storage.session.set({ [VAULT_SESSION_KEY]: material })
  await touchVault()
}

/** The unlocked keys, or null while the vault is locked. */
export async function loadVault(): Promise<VaultKeys | null> {
  const stored = await chrome.storage.session.get(VAULT_SESSION_KEY)
  const material = stored[VAULT_SESSION_KEY] as VaultMaterial | undefined
  if (!material) return null

  await touchVault()
  return importVaultMaterial(material)
}

/** Using the vault pushes the auto-lock back. */
async function touchVault(): Promise<void> {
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
 * The key a tab's pending login is stored under, and the name of the alarm
 * that drops it. Keep both in sync with src/entrypoints/background.ts.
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
  const keys = Object.keys(await chrome.storage.session.get(null)).filter((key) =>
    key.startsWith('pending:')
  )
  await chrome.storage.session.remove(keys)
  await Promise.all(keys.map((key) => chrome.alarms.clear(key)))
}

export async function clearPending(tabId: number): Promise<void> {
  await chrome.storage.session.remove(pendingKey(tabId))
  await chrome.alarms.clear(pendingKey(tabId))
}
