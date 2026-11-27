import type { VaultKeys } from '@montara-pass/shared/crypto/vault'

import { AUTO_LOCK_MINUTES } from '@montara-pass/shared/constants/vault'
import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { clearTotpKeyCache } from '@montara-pass/shared/totp'
import { useSyncExternalStore } from 'react'

import { FOLDER_QUERY_KEY, ITEM_QUERY_KEY } from '../api/query-keys'
import { getStoredSessionSubject, hasStoredSession } from '../auth/token-storage'
import { SIGN_IN_PATH } from '../constants/auth'

export const VAULT_SYNC_CHANNEL = 'montara-pass:vault-sync'
export const VAULT_SYNC_STORAGE_KEY = 'montara-pass:vault-sync-event'

export type VaultSyncEvent =
  | { type: 'lock'; sourceId: string; ts: number }
  | { type: 'sign-out'; sourceId: string; ts: number }
  | { type: 'account-switch'; sub: string | null; sourceId: string; ts: number }

export type VaultSyncEventInput =
  | { type: 'lock' }
  | { type: 'sign-out' }
  | { type: 'account-switch'; sub: string | null }

interface VaultStore {
  /** The unlocked keys, or null while the vault is locked. */
  keys: VaultKeys | null
  /** The JWT `sub` that owns the currently unlocked keys, or null. */
  subject: string | null
  unlock: (keys: VaultKeys, subject?: string | null) => void
  lock: () => void
}

const tabId =
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`

const listeners = new Set<() => void>()

const state: VaultStore = {
  keys: null,
  subject: null,
  unlock: (keys, subject = getStoredSessionSubject()) => setKeys(keys, subject),
  lock: () => {
    const wasUnlocked = state.keys !== null
    setKeys(null, null, { clearAllQueries: false })
    if (wasUnlocked) {
      broadcastVaultEvent({ type: 'lock' })
    }
  },
}

// How many times the vault has locked: an unlock begun before the last lock
// is stale.
let locks = 0
let hadSessionOnUnlock = false

function setKeys(
  keys: VaultKeys | null,
  subject: string | null,
  { clearAllQueries = false }: { clearAllQueries?: boolean } = {}
) {
  if (!keys || (state.subject !== null && subject !== state.subject)) {
    clearTotpKeyCache()
  }
  if (!keys) {
    locks++
    hadSessionOnUnlock = false
    const qc = getQueryClient()
    if (clearAllQueries) {
      qc.clear()
    } else {
      qc.removeQueries({ queryKey: [ITEM_QUERY_KEY] })
      qc.removeQueries({ queryKey: [FOLDER_QUERY_KEY] })
    }
  } else {
    hadSessionOnUnlock = hasStoredSession() || subject !== null
  }
  state.keys = keys
  state.subject = keys ? subject : null
  for (const listener of listeners) listener()
}

/**
 * Lock the vault in this tab without re-broadcasting (used when responding to
 * cross-tab events or session mismatches).
 */
export function lockVaultLocally({ clearAllQueries = false }: { clearAllQueries?: boolean } = {}) {
  setKeys(null, null, { clearAllQueries })
}

let syncChannel: BroadcastChannel | null = null

function getSyncChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!syncChannel) {
    try {
      syncChannel = new BroadcastChannel(VAULT_SYNC_CHANNEL)
      syncChannel.addEventListener('message', (event: MessageEvent<unknown>) => {
        handleIncomingSyncEvent(event.data)
      })
    } catch {
      syncChannel = null
    }
  }
  return syncChannel
}

/**
 * Broadcast a vault/session lifecycle event to all open tabs via
 * `BroadcastChannel` with a `localStorage` `storage`-event fallback.
 */
export function broadcastVaultEvent(event: VaultSyncEventInput): void {
  const payload: VaultSyncEvent = {
    ...event,
    sourceId: tabId,
    ts: Date.now(),
  }

  const channel = getSyncChannel()
  if (channel) {
    try {
      channel.postMessage(payload)
    } catch {
      // Ignore closed channel errors.
    }
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(VAULT_SYNC_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // Ignore storage unavailable / private mode errors.
    }
  }
}

function isVaultSyncEvent(value: unknown): value is VaultSyncEvent {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (typeof record.sourceId !== 'string' || typeof record.ts !== 'number') return false
  return record.type === 'lock' || record.type === 'sign-out' || record.type === 'account-switch'
}

/** Process a sync message received from another tab. Exported for testing. */
export function handleIncomingSyncEvent(raw: unknown): void {
  if (!isVaultSyncEvent(raw)) return
  if (raw.sourceId === tabId) return

  if (raw.type === 'lock') {
    lockVaultLocally({ clearAllQueries: true })
    return
  }

  if (raw.type === 'sign-out') {
    lockVaultLocally({ clearAllQueries: true })
    if (typeof window !== 'undefined' && window.location.pathname !== SIGN_IN_PATH) {
      window.location.assign(SIGN_IN_PATH)
    }
    return
  }

  if (raw.type === 'account-switch') {
    if (
      state.keys === null ||
      state.subject === null ||
      raw.sub === null ||
      state.subject !== raw.sub
    ) {
      // Also bump `locks` when already locked so an in-flight startUnlock()
      // begun for the previous account cannot bind its keys after switch.
      lockVaultLocally({ clearAllQueries: true })
    } else {
      getQueryClient().clear()
    }
  }
}

/**
 * Verify that an unlocked vault still belongs to the active stored session's
 * JWT `sub`. If the session is gone, unbound, or belongs to a different
 * account, locks the vault and clears the React Query cache immediately.
 */
export function verifyVaultSession({
  requireSession = hadSessionOnUnlock,
}: { requireSession?: boolean } = {}): boolean {
  if (!state.keys) return true
  const hasSession = hasStoredSession()
  if (requireSession && !hasSession) {
    lockVaultLocally({ clearAllQueries: true })
    return false
  }
  const currentSub = getStoredSessionSubject()
  if (state.subject === null) {
    if (requireSession || hasSession || currentSub !== null) {
      lockVaultLocally({ clearAllQueries: true })
      return false
    }
    return true
  }
  if (currentSub !== null && currentSub !== state.subject) {
    lockVaultLocally({ clearAllQueries: true })
    return false
  }
  return true
}

/**
 * Guard before vault write operations: ensures the vault is unlocked and bound
 * to the currently stored session's JWT `sub`, preventing cross-account key
 * mixing if another tab signed out or switched accounts.
 */
export function assertVaultWriteSession(): VaultKeys {
  if (!verifyVaultSession({ requireSession: true }) || !state.keys) {
    throw new Error('Your session changed or expired. Unlock your vault again before saving.')
  }
  return state.keys
}

/**
 * Begins an unlock that takes a while (a key derivation, a passkey prompt) and
 * answers how to finish it: with the keys, unless the vault locked or the
 * session subject changed meanwhile. Then the keys are dropped, not restored.
 *
 * Pass `expectedSubject` (e.g. `userKeys.user_id` or `profile.user.id`) so an
 * unlock started after the 15-minute access cookie expired still binds tightly
 * to the account being unlocked and fails closed on cross-account switches.
 */
export function startUnlock(expectedSubject?: string | null): (keys: VaultKeys) => void {
  const begun = locks
  const begunSubject = expectedSubject ?? getStoredSessionSubject()
  return (keys) => {
    if (locks !== begun) return
    if (!begunSubject) return
    const currentSubject = getStoredSessionSubject()
    if (currentSubject !== null && currentSubject !== begunSubject) return
    if (currentSubject === null && !hasStoredSession()) return
    setKeys(keys, currentSubject ?? begunSubject)
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * The unlocked vault keys. Deliberately not persisted: a reload or a new tab
 * starts locked and asks for the master password again. Left unlocked and
 * unused, it locks itself.
 */
export function useVaultStore<T>(selector: (state: VaultStore) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state))
}
useVaultStore.getState = () => state

let autoLock: ReturnType<typeof setTimeout> | undefined
let lockAt = 0

function restartAutoLock() {
  clearTimeout(autoLock)
  if (!useVaultStore.getState().keys) {
    lockAt = 0
    return
  }
  if (!verifyVaultSession()) {
    lockAt = 0
    return
  }
  // The deadline passed while the timer could not run (the computer slept):
  // the click that would push it back locks the vault instead.
  if (lockAt !== 0 && Date.now() >= lockAt) {
    useVaultStore.getState().lock()
    return
  }

  lockAt = Date.now() + AUTO_LOCK_MINUTES * 60_000
  autoLock = setTimeout(() => useVaultStore.getState().lock(), AUTO_LOCK_MINUTES * 60_000)
}

if (typeof window !== 'undefined') {
  getSyncChannel()
  subscribe(restartAutoLock)
  for (const event of ['pointerdown', 'keydown']) {
    window.addEventListener(event, restartAutoLock, { capture: true, passive: true })
  }
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== VAULT_SYNC_STORAGE_KEY || !event.newValue) return
    try {
      handleIncomingSyncEvent(JSON.parse(event.newValue))
    } catch {
      // Ignore malformed storage entries.
    }
  })
  // A timer does not run while the computer sleeps, and another tab may have
  // signed out or switched accounts while this tab was hidden.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return
    if (!verifyVaultSession({ requireSession: true })) return
    if (useVaultStore.getState().keys && lockAt !== 0 && Date.now() >= lockAt) {
      useVaultStore.getState().lock()
    }
  })
}
