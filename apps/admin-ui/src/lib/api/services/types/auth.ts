import type { AxiosResponse } from 'axios'

import type { SignInDto } from '../../dtos/auth/schema'
import type { Profile, SignInData, TotpSetup } from '../../models/user'

// Authula's routes answer with their own bodies, not the {data} envelope.
export type AuthResources = {
  signIn: (body: SignInDto) => Promise<AxiosResponse<SignInData>>
  me: () => Promise<AxiosResponse<Profile>>
  /** session_id ends that session of the caller's instead of the current one. */
  signOut: (body?: { session_id?: string }) => Promise<AxiosResponse<unknown>>
  /** Takes the account password; answers the secret to confirm with a code. */
  totpEnable: (password: string) => Promise<AxiosResponse<TotpSetup>>
  /** Takes the account password and a code from the app or a backup code. */
  totpDisable: (password: string, code: string) => Promise<AxiosResponse<unknown>>
  /** Answers the TOTP step with a code from the authenticator app. */
  totpVerify: (totpToken: string, code: string) => Promise<AxiosResponse<SignInData>>
  /** Answers the TOTP step with a backup code. */
  totpVerifyBackupCode: (totpToken: string, code: string) => Promise<AxiosResponse<SignInData>>
}
