import { AUTH_PATH } from '@montara-pass/shared/constants/api'

import type { AuthResources } from './types/auth'

import { api } from '../client-fetch'

/**
 * Carries the pending token of the TOTP step back to the API, which otherwise
 * keeps it in a cookie that a client on another origin does not send.
 */
const TOTP_TOKEN_HEADER = 'X-TOTP-Token'

const resources = (): AuthResources => ({
  signIn: (body) => api.post(`${AUTH_PATH}/email-password/sign-in`, body),
  me: () => api.get(`${AUTH_PATH}/me`),
  signOut: (body = {}) => api.post(`${AUTH_PATH}/sign-out`, body),
  totpEnable: (password) => api.post(`${AUTH_PATH}/totp/enable`, { password }),
  totpDisable: (password, code) => api.post(`${AUTH_PATH}/totp/disable`, { password, code }),
  totpVerify: (totpToken, code) =>
    api.post(`${AUTH_PATH}/totp/verify`, { code }, { headers: { [TOTP_TOKEN_HEADER]: totpToken } }),
  totpVerifyBackupCode: (totpToken, code) =>
    api.post(
      `${AUTH_PATH}/totp/verify-backup-code`,
      { code },
      { headers: { [TOTP_TOKEN_HEADER]: totpToken } }
    ),
})

export const authServices = resources()
