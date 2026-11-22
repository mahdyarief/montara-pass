import { REDIRECT_CALLBACK_PATH } from '@montara-pass/shared/auth/redirect'

import { throwApiError } from '../api/api-error'
import { services } from '../api/services'
import { storeSignIn } from './email-auth'
import { setSignInMethod } from './sign-in-method'

/** The provider the web app signs in with by redirect (apps/api authula.go). */
export type RedirectProvider = 'google'

// Short-lived first-party flow-pending cookie scoped to the callback path.
// Kept in a cookie rather than sessionStorage so it survives COOP: same-origin
// across the provider redirect.
const OIDC_PENDING_COOKIE = 'webOidcPending'
const OIDC_PENDING_MAX_AGE = 600

function secureCookieAttribute(): string {
  return typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : ''
}

function setPendingRedirectSignIn() {
  if (typeof document === 'undefined') return
  document.cookie = `${OIDC_PENDING_COOKIE}=1; Path=${REDIRECT_CALLBACK_PATH}; Max-Age=${OIDC_PENDING_MAX_AGE}; SameSite=Lax${secureCookieAttribute()}`
}

function hasPendingRedirectSignIn(): boolean {
  if (typeof document === 'undefined') return false
  return new RegExp(`(?:^|;\\s*)${OIDC_PENDING_COOKIE}=1(?:;|$)`).test(document.cookie)
}

/** Clear the redirect sign-in flow-pending cookie on the callback path. */
export function clearPendingRedirectSignIn() {
  if (typeof document === 'undefined') return
  document.cookie = `${OIDC_PENDING_COOKIE}=; Path=${REDIRECT_CALLBACK_PATH}; Max-Age=0; SameSite=Lax${secureCookieAttribute()}`
}

/**
 * Leave for Google. The API sets its flow cookies and
 * answers the provider's URL; the browser comes back to REDIRECT_CALLBACK_PATH
 * on this origin, signed in or at the TOTP step. The provider may call back
 * on the API's own origin (AUTH_BASE_URL), so redirect_to is absolute: the
 * API only redirects to an origin in its CORS_ALLOWED_ORIGINS.
 */
export async function startRedirectSignIn(provider: RedirectProvider) {
  setSignInMethod(provider)
  try {
    const { auth_url } = await services.auth.authorize(
      provider,
      `${window.location.origin}${REDIRECT_CALLBACK_PATH}`
    )
    setPendingRedirectSignIn()
    window.location.assign(auth_url)
  } catch (error) {
    throwApiError(error)
  }
}

/**
 * Finish a redirect sign-in that needed no second step: trade the session
 * cookie the provider's callback set for a token pair, as the other ways in
 * leave one.
 */
export async function completeRedirectSignIn() {
  const pending = hasPendingRedirectSignIn()
  clearPendingRedirectSignIn()
  if (!pending) {
    throw new Error('No sign-in is in progress. Start from the sign-in page.')
  }

  try {
    storeSignIn(await services.auth.token())
  } catch (error) {
    throwApiError(error)
  }
}
