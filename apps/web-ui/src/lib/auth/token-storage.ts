import { createTokenStorage } from '@montara-pass/shared/auth/token-storage'

import { AUTH_STORAGE_KEYS } from '../constants/auth'

/** This app's tokens, under its own cookie names (see shared auth/token-storage.ts). */
export const {
  setAuthTokens,
  getStoredAccessToken,
  getStoredRefreshToken,
  hasStoredSession,
  clearAuthTokens,
} = createTokenStorage(AUTH_STORAGE_KEYS)

/**
 * Extract the `sub` claim from a JWT access token without verifying its
 * signature (used purely for local account-binding and cross-tab mismatch
 * detection; the API still verifies every token server-side).
 */
export function getJwtSubject(jwt: string | null | undefined): string | null {
  if (!jwt) return null
  try {
    const parts = jwt.split('.')
    if (parts.length < 2 || !parts[1]) return null
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const payload = JSON.parse(atob(padded)) as { sub?: unknown }
    return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null
  } catch {
    return null
  }
}

/** The `sub` of the currently stored access token, or null if absent/opaque. */
export function getStoredSessionSubject(): string | null {
  return getJwtSubject(getStoredAccessToken())
}
