import type { QueryClient } from '@tanstack/react-query'

import { getQueryClient } from '@montara-pass/shared/react/query-client'

import { SIGN_IN_PATH } from '../constants/auth'
import { getStoredSessionSubject, hasStoredSession } from './token-storage'

export const ADMIN_SESSION_SYNC_CHANNEL = 'montara-pass:admin-session-sync'
export const ADMIN_SESSION_SYNC_STORAGE_KEY = 'montara-pass:admin-session-sync-event'

export type AdminSessionSyncEvent =
  | { type: 'sign-out'; sourceId: string; ts: number }
  | { type: 'account-switch'; sub: string | null; sourceId: string; ts: number }

export type AdminSessionSyncEventInput =
  | { type: 'sign-out' }
  | { type: 'account-switch'; sub: string | null }

const tabId =
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`

let activeSubject: string | null = null
let syncChannel: BroadcastChannel | null = null

export function getActiveAdminSubject(): string | null {
  return activeSubject
}

export function setActiveAdminSubject(
  sub: string | null,
  queryClient: QueryClient = getQueryClient()
): void {
  if (activeSubject !== null && sub !== activeSubject) {
    queryClient.clear()
  }
  activeSubject = sub
}

/**
 * Reconcile this tab's cached React Query state against the stored admin
 * session cookies. Clears the cache on sign-out or JWT `sub` change.
 */
export function syncAdminSession(queryClient: QueryClient = getQueryClient()): boolean {
  if (!hasStoredSession()) {
    activeSubject = null
    queryClient.clear()
    return false
  }
  const currentSub = getStoredSessionSubject()
  if (currentSub !== null) {
    if (activeSubject !== null && currentSub !== activeSubject) {
      queryClient.clear()
    }
    activeSubject = currentSub
  }
  return true
}

function getSyncChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!syncChannel) {
    try {
      syncChannel = new BroadcastChannel(ADMIN_SESSION_SYNC_CHANNEL)
      syncChannel.addEventListener('message', (event: MessageEvent<unknown>) => {
        handleIncomingAdminSyncEvent(event.data)
      })
    } catch {
      syncChannel = null
    }
  }
  return syncChannel
}

/**
 * Broadcast an admin session lifecycle event to all open tabs via
 * `BroadcastChannel` with a `localStorage` `storage`-event fallback.
 */
export function broadcastAdminSessionEvent(event: AdminSessionSyncEventInput): void {
  const payload: AdminSessionSyncEvent = {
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
      window.localStorage?.setItem(ADMIN_SESSION_SYNC_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // Ignore storage unavailable / private mode errors.
    }
  }
}

function isAdminSessionSyncEvent(value: unknown): value is AdminSessionSyncEvent {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (typeof record.sourceId !== 'string' || typeof record.ts !== 'number') return false
  return record.type === 'sign-out' || record.type === 'account-switch'
}

/** Process a sync message received from another tab. Exported for testing. */
export function handleIncomingAdminSyncEvent(
  raw: unknown,
  queryClient: QueryClient = getQueryClient()
): void {
  if (!isAdminSessionSyncEvent(raw)) return
  if (raw.sourceId === tabId) return

  if (raw.type === 'sign-out') {
    activeSubject = null
    queryClient.clear()
    if (typeof window !== 'undefined' && window.location.pathname !== SIGN_IN_PATH) {
      window.location.assign(SIGN_IN_PATH)
    }
    return
  }

  if (raw.type === 'account-switch') {
    if (activeSubject === null || raw.sub === null || activeSubject !== raw.sub) {
      queryClient.clear()
    }
    activeSubject = raw.sub
  }
}

if (typeof window !== 'undefined') {
  getSyncChannel()
  window.addEventListener?.('storage', (event: StorageEvent) => {
    if (event.key !== ADMIN_SESSION_SYNC_STORAGE_KEY || !event.newValue) return
    try {
      handleIncomingAdminSyncEvent(JSON.parse(event.newValue))
    } catch {
      // Ignore malformed storage entries.
    }
  })
  document.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState === 'hidden') return
    if (!syncAdminSession()) {
      if (window.location.pathname !== SIGN_IN_PATH) {
        window.location.assign(SIGN_IN_PATH)
      }
    }
  })
}
