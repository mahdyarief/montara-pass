import type { SignInDto, SignUpDto } from '@montara-pass/shared/api/dtos/auth/schema'
import type {
  AuthorizeData,
  PasskeyCeremony,
  PasskeySignInData,
  Profile,
  SignInData,
  SignInOptions,
  TokenPair,
  TotpSetup,
} from '@montara-pass/shared/api/models/user'

import { TOTP_TOKEN_HEADER } from '@montara-pass/shared/auth/totp'
import { AUTH_PATH } from '@montara-pass/shared/constants/api'

import { request } from '../client-fetch'

// The header the API reads the Turnstile token from.
const turnstileHeader = (token?: string): Record<string, string> =>
  token ? { 'X-Turnstile-Token': token } : {}

// The pending token of a sign-in stopped at the TOTP step. A redirect
// sign-in has none to send: the API reads it from its HttpOnly cookie.
const totpHeader = (token?: string): Record<string, string> =>
  token ? { [TOTP_TOKEN_HEADER]: token } : {}

// Authula's routes answer with their own bodies, not the {data} envelope.
export const authServices = {
  signIn: (body: SignInDto) =>
    request<SignInData>('POST', `${AUTH_PATH}/email-password/sign-in`, { body }),
  // callback_url: where the verification link sends the browser once accepted.
  // turnstile: the Cloudflare Turnstile token, when the form renders one.
  signUp: (body: SignUpDto & { callback_url?: string }, turnstile?: string) =>
    request<SignInData>('POST', `${AUTH_PATH}/email-password/sign-up`, {
      body,
      headers: turnstileHeader(turnstile),
    }),
  // callback_url: where the reset link sends the browser, with the token added.
  requestPasswordReset: (body: { email: string; callback_url: string }, turnstile?: string) =>
    request<unknown>('POST', `${AUTH_PATH}/email-password/request-password-reset`, {
      body,
      headers: turnstileHeader(turnstile),
    }),
  resetPassword: (body: { token: string; password: string }) =>
    request<unknown>('POST', `${AUTH_PATH}/email-password/change-password`, { body }),
  me: () => request<Profile>('GET', `${AUTH_PATH}/me`),
  /** Begins a passkey sign-in: a challenge any passkey on any account can sign. */
  passkeyOptions: () => request<PasskeyCeremony>('POST', `${AUTH_PATH}/passkey/options`),
  passkeySignIn: (body: { ceremony: string; credential: unknown }) =>
    request<PasskeySignInData>('POST', `${AUTH_PATH}/passkey/sign-in`, { body }),
  // session_id ends that session of the caller's instead of the current one.
  signOut: (body: { session_id?: string } = {}) =>
    request<unknown>('POST', `${AUTH_PATH}/sign-out`, { body }),
  // Both take the account password.
  totpEnable: (password: string) =>
    request<TotpSetup>('POST', `${AUTH_PATH}/totp/enable`, { body: { password } }),
  totpDisable: (password: string, code: string) =>
    request<unknown>('POST', `${AUTH_PATH}/totp/disable`, { body: { password, code } }),
  /** Answers the TOTP step with a code from the authenticator app. */
  totpVerify: (totpToken: string | undefined, code: string) =>
    request<SignInData>('POST', `${AUTH_PATH}/totp/verify`, {
      body: { code },
      headers: totpHeader(totpToken),
    }),
  /** Answers the TOTP step with a backup code. */
  totpVerifyBackupCode: (totpToken: string | undefined, code: string) =>
    request<SignInData>('POST', `${AUTH_PATH}/totp/verify-backup-code`, {
      body: { code },
      headers: totpHeader(totpToken),
    }),
  /** Begins answering the TOTP step with a passkey instead: 404 when the account has none. */
  passkeySecondFactorOptions: (totpToken?: string) =>
    request<PasskeyCeremony>('POST', `${AUTH_PATH}/passkey/second-factor/options`, {
      headers: totpHeader(totpToken),
    }),
  passkeySecondFactorVerify: (
    totpToken: string | undefined,
    body: { ceremony: string; credential: unknown }
  ) =>
    request<PasskeySignInData>('POST', `${AUTH_PATH}/passkey/second-factor/verify`, {
      body,
      headers: totpHeader(totpToken),
    }),
  /** The redirect sign-ins this server offers. */
  signInOptions: () => request<SignInOptions>('GET', `${AUTH_PATH}/sign-in-options`),
  /**
   * Begins a Google sign-in: the API sets its flow cookies and answers
   * the provider's URL. redirect_to is this app's absolute callback URL; the
   * API redirects only to origins in its CORS_ALLOWED_ORIGINS.
   */
  authorize: (provider: string, redirectTo: string) =>
    request<AuthorizeData>('GET', `${AUTH_PATH}/oauth2/authorize/${encodeURIComponent(provider)}`, {
      params: { redirect_to: redirectTo },
    }),
  /** A token pair for the session cookie a redirect sign-in set. */
  token: () => request<TokenPair>('POST', `${AUTH_PATH}/token`),
}
