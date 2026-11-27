import type { SignInDto } from '@montara-pass/shared/api/dtos/auth/schema'
import type { SignInData } from '@montara-pass/shared/api/models/user'
import type { AxiosError } from 'axios'

import { getQueryClient } from '@montara-pass/shared/react/query-client'

import { axiosErrorMessage } from '../api/axios-error'
import { services } from '../api/services'
import { broadcastAdminSessionEvent, setActiveAdminSubject } from './session-sync'
import { clearAuthTokens, getJwtSubject, setAuthTokens } from './token-storage'

export const SUPER_USER_QUERY_KEY = ['super-user']

const status = (error: unknown) => (error as AxiosError | undefined)?.response?.status

/**
 * Whether the signed-in user is a super user, from GET /me/role; a dead
 * session (401) is not one either. An OIDC sign-in to the admin panel makes
 * its account one (apps/api oidcGate).
 */
export async function isSuperUser() {
  try {
    return (await services.auth.role()).data.data.role === 'super_user'
  } catch (error) {
    if (status(error) === 401) return false
    throw error
  }
}

/**
 * Sign in with email and account password. A user who turned TOTP on gets no
 * tokens yet but a `totpToken`, for {@link verifyTotp}.
 */
export async function signInWithEmail(body: SignInDto): Promise<{ totpToken?: string }> {
  let res
  try {
    res = await services.auth.signIn(body)
  } catch (error) {
    if (status(error) === 401) {
      throw new Error('That email and account password do not match. Check both and try again.')
    }
    throw new Error(axiosErrorMessage(error))
  }
  if (res.data.totp_token) return { totpToken: res.data.totp_token }

  await startSession(res.data)
  return {}
}

/**
 * Finish a sign-in that stopped at the TOTP step, with a code from the app or
 * a backup code. Backup codes are lowercase; a phone keyboard may have
 * capitalised one.
 */
export async function verifyTotp(totpToken: string | undefined, code: string) {
  let res
  try {
    res = /^\d{6}$/.test(code)
      ? await services.auth.totpVerify(totpToken, code)
      : await services.auth.totpVerifyBackupCode(totpToken, code.toLowerCase())
  } catch (error) {
    throw new Error(axiosErrorMessage(error))
  }
  await startSession(res.data)
}

/**
 * Turn TOTP on with a code from the app for the secret POST /totp/enable
 * answered. Verifying starts a new session, so its tokens are kept and the
 * session this admin was using is ended.
 */
export async function confirmTotp(totpToken: string, code: string) {
  if (!/^\d{6}$/.test(code)) {
    throw new Error('Enter the 6-digit code from your authenticator app.')
  }
  try {
    const old = (await services.auth.me()).data.session.id
    const { data } = await services.auth.totpVerify(totpToken, code)
    if (data.access_token) {
      setAuthTokens({ accessToken: data.access_token, refreshToken: data.refresh_token })
      setActiveAdminSubject(getJwtSubject(data.access_token))
    }
    await services.auth.signOut({ session_id: old }).catch(() => {})
  } catch (error) {
    throw new Error(axiosErrorMessage(error))
  }
}

/**
 * Store the tokens for the axios interceptor in client-fetch.ts; anyone but a
 * super user is signed out again.
 */
export async function startSession(data: Pick<SignInData, 'access_token' | 'refresh_token'>) {
  getQueryClient().clear()
  if (!data.access_token) {
    setActiveAdminSubject(null)
    throw new Error('The server did not start a session. Try signing in again.')
  }
  const nextSub = getJwtSubject(data.access_token)
  setAuthTokens({ accessToken: data.access_token, refreshToken: data.refresh_token })
  setActiveAdminSubject(nextSub)
  broadcastAdminSessionEvent({ type: 'account-switch', sub: nextSub })

  let superUser = false
  try {
    superUser = await isSuperUser()
  } finally {
    // Also when the check itself failed: no half-signed-in state is kept.
    if (!superUser) await signOut()
  }
  if (!superUser) throw new Error('Only super users can sign in to the admin.')
}

/** Best-effort: a session that is already gone still leaves the client signed out. */
export async function signOut() {
  try {
    await services.auth.signOut()
  } catch {
    // Ignore: there is no session left to end.
  } finally {
    clearAuthTokens()
    setActiveAdminSubject(null)
    getQueryClient().clear()
    broadcastAdminSessionEvent({ type: 'sign-out' })
  }
}
