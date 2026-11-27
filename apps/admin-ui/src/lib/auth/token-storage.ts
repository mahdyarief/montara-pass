import { createTokenStorage, getJwtSubject } from '@montara-pass/shared/auth/token-storage'

import { AUTH_STORAGE_KEYS } from '../constants/auth'

export { getJwtSubject }

/** This app's tokens, under its own cookie names (see shared auth/token-storage.ts). */
export const {
  setAuthTokens,
  getStoredAccessToken,
  getStoredRefreshToken,
  getStoredSessionSubject,
  hasStoredSession,
  clearAuthTokens,
} = createTokenStorage(AUTH_STORAGE_KEYS)
