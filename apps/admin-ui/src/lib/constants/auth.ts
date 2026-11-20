// Own names, not the web app's: both apps run on localhost in development,
// and cookies are shared across ports.
export const AUTH_STORAGE_KEYS = {
  REFRESH_TOKEN: 'adminRefreshToken',
  ACCESS_TOKEN: 'adminAccessToken',
} as const

/** Path the browser is sent to when there is no session. */
export const SIGN_IN_PATH = '/sign-in'

/** Where a signed-in user lands. */
export const HOME_PATH = '/dashboard'
