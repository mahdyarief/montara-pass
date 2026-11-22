import { AUTH_PATH } from '@montara-pass/shared/constants/api'

import type { AuthResources } from './types/auth'

import { api } from '../client-fetch'

/**
 * Carries the pending token of the TOTP step back to the API, which otherwise
 * keeps it in a cookie that a client on another origin does not send.
 */
const TOTP_TOKEN_HEADER = 'X-TOTP-Token'

// An OIDC sign-in has no pending token to send: the API reads its cookie.
const totpHeaders = (token?: string) => ({ headers: token ? { [TOTP_TOKEN_HEADER]: token } : {} })

const resources = (): AuthResources => ({
  signIn: (body) => api.post(`${AUTH_PATH}/email-password/sign-in`, body),
  me: () => api.get(`${AUTH_PATH}/me`),
  passkeyOptions: () => api.post(`${AUTH_PATH}/passkey/options`),
  passkeySignIn: (body) => api.post(`${AUTH_PATH}/passkey/sign-in`, body),
  signOut: (body = {}) => api.post(`${AUTH_PATH}/sign-out`, body),
  totpEnable: (password) => api.post(`${AUTH_PATH}/totp/enable`, { password }),
  totpDisable: (password, code) => api.post(`${AUTH_PATH}/totp/disable`, { password, code }),
  totpVerify: (totpToken, code) =>
    api.post(`${AUTH_PATH}/totp/verify`, { code }, totpHeaders(totpToken)),
  totpVerifyBackupCode: (totpToken, code) =>
    api.post(`${AUTH_PATH}/totp/verify-backup-code`, { code }, totpHeaders(totpToken)),
  passkeySecondFactorOptions: (totpToken) =>
    api.post(`${AUTH_PATH}/passkey/second-factor/options`, {}, totpHeaders(totpToken)),
  passkeySecondFactorVerify: (totpToken, body) =>
    api.post(`${AUTH_PATH}/passkey/second-factor/verify`, body, totpHeaders(totpToken)),
  signInOptions: () => api.get(`${AUTH_PATH}/sign-in-options`),
  role: () => api.get('/api/v1/me/role'),
  authorize: (provider, redirectTo) =>
    api.get(`${AUTH_PATH}/oauth2/authorize/${provider}`, { params: { redirect_to: redirectTo } }),
  token: () => api.post(`${AUTH_PATH}/token`),
})

export const authServices = resources()
