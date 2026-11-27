import type { TokenPair } from '@montara-pass/shared/api/models/user'

import { AUTH_PATH } from '@montara-pass/shared/constants/api'
import { getQueryClient } from '@montara-pass/shared/react/query-client'
import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'

import { env } from '@/config/env'

import {
  broadcastAdminSessionEvent,
  getActiveAdminSubject,
  setActiveAdminSubject,
} from '../auth/session-sync'
import {
  clearAuthTokens,
  getJwtSubject,
  getStoredAccessToken,
  getStoredRefreshToken,
  getStoredSessionSubject,
  setAuthTokens,
} from '../auth/token-storage'
import { SIGN_IN_PATH } from '../constants/auth'

const TIME_OUT = 60_000

/**
 * The one axios instance every service uses. The access token issued at
 * sign-in is kept by `token-storage.ts` and sent as a Bearer header, so the
 * API can live on another origin (VITE_API_URL).
 */
export const api = axios.create({
  baseURL: env.VITE_API_URL,
  timeout: TIME_OUT,
  // The OIDC sign-in's session and TOTP-pending cookies are HttpOnly on the
  // API's origin: axios defaults to sending no credentials cross-origin, so
  // POST /v1/auth/token would see no session cookie without this.
  withCredentials: true,
})

type RetriableConfig = InternalAxiosRequestConfig & {
  _retried?: boolean
  _initialSub?: string | null
}

api.interceptors.request.use((config) => {
  const retriable = config as RetriableConfig
  if (retriable._initialSub === undefined) {
    retriable._initialSub = getStoredSessionSubject() ?? getActiveAdminSubject()
  }
  const accessToken = getStoredAccessToken()
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`
  }

  // A write names itself, so the API runs it once however often it arrives.
  // The key is kept when the request is sent again after a token refresh.
  const safe = ['get', 'head', 'options'].includes((config.method ?? 'get').toLowerCase())
  if (!safe && !config.headers.has('Idempotency-Key')) {
    config.headers.set('Idempotency-Key', crypto.randomUUID())
  }
  return config
})

/** Trade the stored refresh token for a new token pair and store it. */
async function refreshTokens() {
  const prevSub = getActiveAdminSubject() ?? getStoredSessionSubject()
  const refreshToken = getStoredRefreshToken()
  if (!refreshToken) {
    throw new Error('No refresh token')
  }

  const res = await api.post<TokenPair>(`${AUTH_PATH}/token/refresh`, {
    refresh_token: refreshToken,
  })

  const nextSub = getJwtSubject(res.data.access_token)
  setAuthTokens({
    accessToken: res.data.access_token,
    refreshToken: res.data.refresh_token,
  })
  if (prevSub !== null && nextSub !== prevSub) {
    setActiveAdminSubject(nextSub)
    broadcastAdminSessionEvent({ type: 'account-switch', sub: nextSub })
  } else if (nextSub !== null) {
    setActiveAdminSubject(nextSub)
  }
}

// One refresh at a time: requests that fail together wait on the same call.
let refreshing: Promise<unknown> | null = null

/** A 401 on these is a wrong password, passkey or token exchange, not a dead session. */
export function isRecoverableAuthUrl(url: string): boolean {
  return ![
    `${AUTH_PATH}/email-password/`,
    `${AUTH_PATH}/totp/verify`,
    `${AUTH_PATH}/passkey/`,
    `${AUTH_PATH}/token`,
  ].some((prefix) => url.startsWith(prefix))
}

api.interceptors.response.use(undefined, async (error: AxiosError) => {
  if (error.code === 'ERR_NETWORK') {
    throw new Error('The server could not be reached. Check the connection and try again.')
  }

  const config = error.config as RetriableConfig | undefined
  const url = config?.url ?? ''
  const recoverable =
    error.response?.status === 401 && config !== undefined && isRecoverableAuthUrl(url)

  if (!recoverable) {
    return Promise.reject(error)
  }

  const initialSub = config._initialSub ?? null

  // The access token expired: trade the refresh token for a new one, then
  // replay the request once only if the active session belongs to the same account.
  if (!config._retried && getStoredRefreshToken()) {
    config._retried = true
    refreshing ??= refreshTokens().finally(() => {
      refreshing = null
    })

    let refreshed = false
    try {
      await refreshing
      refreshed = true
    } catch {
      // Refresh failed (400/401/403/etc.): fall through to clear dead tokens.
    }
    if (refreshed) {
      const currentSub = getStoredSessionSubject()
      if (initialSub !== null && currentSub !== initialSub) {
        getQueryClient().clear()
        return Promise.reject(new Error('Your session changed. Try again.'))
      }
      return await api(config)
    }
  }

  // The session is gone for good; avoid wiping cookies if another tab already
  // switched the browser session to a different admin account.
  const latestSub = getStoredSessionSubject()
  const switchedAccount = initialSub !== null && latestSub !== null && latestSub !== initialSub
  getQueryClient().clear()
  if (switchedAccount) {
    setActiveAdminSubject(latestSub)
  } else {
    clearAuthTokens()
    setActiveAdminSubject(null)
    broadcastAdminSessionEvent({ type: 'sign-out' })
    if (typeof window !== 'undefined' && window.location.pathname !== SIGN_IN_PATH) {
      window.location.assign(SIGN_IN_PATH)
    }
  }
  return Promise.reject(error)
})
