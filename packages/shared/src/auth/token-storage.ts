// The API's tokens kept in cookies, the same in the web app and the admin
// panel. Each names its own cookies: both run on localhost in development,
// and cookies are shared across ports. The API client reads the access token
// from here and sends it as a Bearer header, which is what lets a UI talk to
// an API on another origin.

const isBrowser = typeof window !== 'undefined'

// The API issues 15-minute access tokens and 24-hour refresh tokens.
const DEFAULT_ACCESS_TOKEN_MAX_AGE = 15 * 60
const REFRESH_TOKEN_MAX_AGE = 60 * 60 * 24

export interface AuthTokens {
  accessToken: string
  refreshToken?: string
}

/** The cookie names one app keeps its tokens under. */
export interface TokenCookieNames {
  ACCESS_TOKEN: string
  REFRESH_TOKEN: string
}

function writeCookie(name: string, value: string, maxAgeSeconds: number) {
  if (!isBrowser) return

  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`
}

function readCookie(name: string): string | null {
  if (!isBrowser) return null

  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

function removeCookie(name: string) {
  if (!isBrowser) return

  document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`
}

/**
 * Seconds until a JWT expires, read from its `exp` claim. The refresh endpoint
 * returns no `expires_in`, so the token itself is the one source every caller
 * can rely on.
 */
function secondsUntilExpiry(jwt: string): number {
  try {
    const payload = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { exp } = JSON.parse(atob(payload)) as { exp?: number }
    const seconds = Math.floor((exp ?? 0) - Date.now() / 1000)
    return seconds > 0 ? seconds : DEFAULT_ACCESS_TOKEN_MAX_AGE
  } catch {
    return DEFAULT_ACCESS_TOKEN_MAX_AGE
  }
}

/** Token storage under one app's cookie names. */
export function createTokenStorage(names: TokenCookieNames) {
  const getStoredAccessToken = (): string | null => readCookie(names.ACCESS_TOKEN)
  const getStoredRefreshToken = (): string | null => readCookie(names.REFRESH_TOKEN)

  return {
    /** Persist backend-issued auth tokens in cookies. */
    setAuthTokens({ accessToken, refreshToken }: AuthTokens) {
      writeCookie(names.ACCESS_TOKEN, accessToken, secondsUntilExpiry(accessToken))
      if (refreshToken) writeCookie(names.REFRESH_TOKEN, refreshToken, REFRESH_TOKEN_MAX_AGE)
    },
    getStoredAccessToken,
    getStoredRefreshToken,
    /** True when a token that can still produce a session is stored. */
    hasStoredSession: (): boolean => Boolean(getStoredAccessToken() || getStoredRefreshToken()),
    /** Remove all backend-issued auth tokens from cookies. */
    clearAuthTokens() {
      removeCookie(names.ACCESS_TOKEN)
      removeCookie(names.REFRESH_TOKEN)
    },
  }
}
