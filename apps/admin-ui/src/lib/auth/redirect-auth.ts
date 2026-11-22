import { REDIRECT_CALLBACK_PATH } from '@montara-pass/shared/auth/redirect'

import { axiosErrorMessage } from '../api/axios-error'
import { services } from '../api/services'
import { startSession } from './email-auth'

/**
 * The admin panel's OIDC provider (apps/api cmd/api/oidc.go): the same client
 * as the web app's, calling back on the admin panel's own origin.
 */
const OIDC_PROVIDER = 'oidc-admin'

/**
 * Leave for the OIDC provider. The API sets its flow cookies and answers the
 * provider's URL; the browser comes back to REDIRECT_CALLBACK_PATH here,
 * signed in or at the TOTP step. The provider may call back on the API's own
 * origin, so redirect_to is absolute: the API only redirects to an origin in
 * its CORS_ALLOWED_ORIGINS.
 */
export async function startOidcSignIn() {
  let authURL
  try {
    authURL = (
      await services.auth.authorize(
        OIDC_PROVIDER,
        `${window.location.origin}${REDIRECT_CALLBACK_PATH}`
      )
    ).data.auth_url
  } catch (error) {
    throw new Error(axiosErrorMessage(error))
  }
  window.location.assign(authURL)
}

/**
 * Finish an OIDC sign-in that needed no second step: trade the session
 * cookie the callback set for tokens. Anyone but a super user is signed out
 * again, as with a password.
 */
export async function completeOidcSignIn() {
  let tokens
  try {
    tokens = (await services.auth.token()).data
  } catch (error) {
    throw new Error(axiosErrorMessage(error))
  }
  await startSession(tokens)
}
