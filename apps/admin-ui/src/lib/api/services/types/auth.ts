import type { SignInDto } from '@montara-pass/shared/api/dtos/auth/schema'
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
import type { AxiosResponse } from 'axios'

// Authula's routes answer with their own bodies, not the {data} envelope.
export type AuthResources = {
  signIn: (body: SignInDto) => Promise<AxiosResponse<SignInData>>
  me: () => Promise<AxiosResponse<Profile>>
  /** Begins a passkey sign-in: a challenge any passkey on any account can sign. */
  passkeyOptions: () => Promise<AxiosResponse<PasskeyCeremony>>
  passkeySignIn: (body: {
    ceremony: string
    credential: unknown
  }) => Promise<AxiosResponse<PasskeySignInData>>
  /** session_id ends that session of the caller's instead of the current one. */
  signOut: (body?: { session_id?: string }) => Promise<AxiosResponse<unknown>>
  /** Takes the account password; answers the secret to confirm with a code. */
  totpEnable: (password: string) => Promise<AxiosResponse<TotpSetup>>
  /** Takes the account password and a code from the app or a backup code. */
  totpDisable: (password: string, code: string) => Promise<AxiosResponse<unknown>>
  /**
   * Answers the TOTP step with a code from the authenticator app. No token for
   * an OIDC sign-in: the API reads its HttpOnly cookie.
   */
  totpVerify: (totpToken: string | undefined, code: string) => Promise<AxiosResponse<SignInData>>
  /** Answers the TOTP step with a backup code. */
  totpVerifyBackupCode: (
    totpToken: string | undefined,
    code: string
  ) => Promise<AxiosResponse<SignInData>>
  /** Begins answering the TOTP step with a passkey instead: 404 when the account has none. */
  passkeySecondFactorOptions: (totpToken?: string) => Promise<AxiosResponse<PasskeyCeremony>>
  passkeySecondFactorVerify: (
    totpToken: string | undefined,
    body: { ceremony: string; credential: unknown }
  ) => Promise<AxiosResponse<PasskeySignInData>>
  /** The signed-in user's role: the admin panel lets in only super users. */
  role: () => Promise<AxiosResponse<{ data: { role: 'user' | 'super_user' } }>>
  /** The redirect sign-ins the server offers. */
  signInOptions: () => Promise<AxiosResponse<SignInOptions>>
  /** Begins an OIDC sign-in: the provider's URL, with the flow cookies set. */
  authorize: (provider: string, redirectTo: string) => Promise<AxiosResponse<AuthorizeData>>
  /** A token pair for the session cookie a redirect sign-in set. */
  token: () => Promise<AxiosResponse<TokenPair>>
}
