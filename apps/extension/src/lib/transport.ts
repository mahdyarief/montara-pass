import type { Models } from '@montara-pass/shared/api/models'

import { AUTH_PATH } from '@montara-pass/shared/constants/api'

import { serverAllowed } from './origin'
import { clearAllPending, jwtSub, lockVault } from './session'
import { clearTokens, getSettings, getTokens, saveTokens } from './storage'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** Thrown when the session is gone and the user has to sign in again. */
export class SignedOutError extends ApiError {
  constructor() {
    super('Your session has expired. Sign in again.', 401)
    this.name = 'SignedOutError'
  }
}

type ErrorBody = { message?: string; errors?: { message: string }[] }

export async function errorFrom(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as ErrorBody | null
  const details = (body?.errors ?? []).map((e) => e.message).join('\n')
  const message = [body?.message || res.statusText || 'Request failed', details]
    .filter(Boolean)
    .join(':\n')
  return new ApiError(message, res.status)
}

export async function send(
  path: string,
  init: RequestInit,
  accessToken?: string,
  idempotencyKey?: string
): Promise<Response> {
  const { apiUrl } = await getSettings()
  // A server saved before https was required: nothing, tokens least of
  // all, is sent to it until it is changed in settings.
  if (!serverAllowed(apiUrl)) {
    throw new ApiError(`${apiUrl} does not use https. Change the server in Server settings.`, 0)
  }

  try {
    return await fetch(apiUrl + path, {
      ...init,
      // The API is called with the bearer token only; its session cookie is
      // the web app's business.
      credentials: 'omit',
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
    })
  } catch {
    throw new ApiError(`Could not reach the server at ${apiUrl}.`, 0)
  }
}

// One refresh at a time: requests that fail together wait on the same call.
let refreshing: Promise<string> | null = null

async function refreshAccessToken(): Promise<string> {
  const tokens = await getTokens()
  if (!tokens) throw new SignedOutError()
  if (!tokens.refreshToken) {
    // Let the signed-in profile rotate its own refresh token.
    await chrome.storage.session.set({ desktopRefresh: crypto.randomUUID() })
    for (let i = 0; i < 50; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      const next = await getTokens()
      if (!next || next.refreshToken) break
      if (next.accessToken !== tokens.accessToken) return next.accessToken
    }
    throw new ApiError('The signed-in browser could not renew your session. Try again.', 503)
  }
  const prevSub = jwtSub(tokens.accessToken)

  const res = await send(`${AUTH_PATH}/token/refresh`, {
    method: 'POST',
    body: JSON.stringify({ refresh_token: tokens.refreshToken }),
  })
  if (!res.ok) {
    if (res.status >= 500 || res.status === 429) throw await errorFrom(res)
    const latestSub = jwtSub((await getTokens())?.accessToken)
    const switchedAccount = prevSub !== null && latestSub !== null && latestSub !== prevSub
    await lockVault()
    await clearAllPending()
    if (!switchedAccount) await clearTokens()
    throw new SignedOutError()
  }

  const pair = (await res.json()) as Models.TokenPair
  const nextSub = jwtSub(pair.access_token)
  if (prevSub !== null && nextSub !== prevSub) {
    await lockVault()
    await clearAllPending()
  }
  if ((await getTokens())?.refreshToken !== tokens.refreshToken) throw new SignedOutError()
  await saveTokens({ accessToken: pair.access_token, refreshToken: pair.refresh_token })
  return pair.access_token
}

export function renewAccess(previous?: string) {
  // One token rotation at a time across popup, inline frame and background.
  const refresh = async () => {
    const current = await getTokens()
    if (previous && current && current.accessToken !== previous) return current.accessToken
    return refreshAccessToken()
  }
  const locks = globalThis.navigator?.locks
  refreshing ??= (locks ? locks.request('montara-pass-refresh', refresh) : refresh()).finally(
    () => {
      refreshing = null
    }
  )
  return refreshing
}
