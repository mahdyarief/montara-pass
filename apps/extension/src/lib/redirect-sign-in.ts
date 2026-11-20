import { redirectErrorMessage } from '@montara-pass/shared/auth/redirect'
import { AUTH_PATH } from '@montara-pass/shared/constants/api'

// Google and OIDC sign-in from the popup. The browser's identity window
// (identity.launchWebAuthFlow) opens the API's authorize URL as a page; the
// API's callback sends it back to the extension's redirect URL with the
// result in the fragment (apps/api cmd/api/extension_signin.go). That window
// closes the popup, so the background script runs the flow and keeps its end
// in session storage until the popup opens again and reads it.
// Keep the key in sync with REDIRECT_RESULT_KEY in src/entrypoints/background.ts.

export type RedirectProvider = 'google' | 'oidc'

export const REDIRECT_RESULT_KEY = 'redirect-sign-in'

/** What the flow's window ended at, as the background keeps it. */
interface StoredRedirect {
  url: string
  at: number
}

/** An end nobody read soon after is stale: its tokens are not signed in by surprise. */
const RESULT_TTL_MS = 5 * 60_000

export type RedirectResult =
  | { kind: 'tokens'; accessToken: string; refreshToken: string }
  | { kind: 'totp'; totpToken: string }
  | { kind: 'error'; message: string }

/** Safari, and Firefox for Android, have no identity window. */
export function redirectSignInSupported(): boolean {
  return typeof globalThis.chrome?.identity?.launchWebAuthFlow === 'function'
}

/** The API's authorize URL, opened as a page that redirects to the provider. */
export function authorizeUrl(apiUrl: string, provider: RedirectProvider, redirectTo: string) {
  const query = new URLSearchParams({ mode: 'redirect', redirect_to: redirectTo })
  return `${apiUrl}${AUTH_PATH}/oauth2/authorize/${provider}?${query}`
}

/** Reads the redirect URL the API's callback ended the flow at. */
export function parseRedirectResult(raw: string): RedirectResult {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { kind: 'error', message: redirectErrorMessage('') }
  }

  const error = url.searchParams.get('error')
  if (error) return { kind: 'error', message: redirectErrorMessage(error) }

  const fragment = new URLSearchParams(url.hash.slice(1))
  const accessToken = fragment.get('access_token')
  const refreshToken = fragment.get('refresh_token')
  if (accessToken && refreshToken) return { kind: 'tokens', accessToken, refreshToken }

  const totpToken = fragment.get('totp_token')
  if (totpToken) return { kind: 'totp', totpToken }

  return { kind: 'error', message: redirectErrorMessage('') }
}

/**
 * The end of a flow the background ran, once: read and dropped. Null when
 * there is none, or the window was closed before it ended.
 */
export async function takeRedirectResult(): Promise<RedirectResult | null> {
  const stored = (await chrome.storage.session.get(REDIRECT_RESULT_KEY))[REDIRECT_RESULT_KEY] as
    | StoredRedirect
    | undefined
  if (!stored) return null
  await chrome.storage.session.remove(REDIRECT_RESULT_KEY)
  return Date.now() - stored.at < RESULT_TTL_MS ? parseRedirectResult(stored.url) : null
}

/**
 * Has the background run the flow. Resolves once it ends, when the popup is
 * still open to hear it (the full-tab view); a closed popup reads the end
 * with {@link takeRedirectResult} when it opens again.
 */
export async function runRedirectSignIn(apiUrl: string, provider: RedirectProvider) {
  const url = authorizeUrl(apiUrl, provider, chrome.identity.getRedirectURL('callback'))
  await chrome.runtime.sendMessage({ type: 'auth:redirect', url })
}
