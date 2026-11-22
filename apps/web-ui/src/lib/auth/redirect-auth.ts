import { REDIRECT_CALLBACK_PATH } from '@montara-pass/shared/auth/redirect'

import { throwApiError } from '../api/api-error'
import { services } from '../api/services'
import { storeSignIn } from './email-auth'
import { setSignInMethod } from './sign-in-method'

/** The provider the web app signs in with by redirect (apps/api authula.go). */
export type RedirectProvider = 'google'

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
  try {
    storeSignIn(await services.auth.token())
  } catch (error) {
    throwApiError(error)
  }
}
