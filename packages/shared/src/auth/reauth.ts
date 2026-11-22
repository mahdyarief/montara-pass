// An account without an account password (made with Google or OIDC), and
// every account while DISABLE_PASSWORD_LOGIN is on, has nothing to type
// before an account change the password guards: turning TOTP on or off,
// adding a passkey, changing the master password. The API takes a sign-in on
// the current session within 10 minutes instead (apps/api
// handlers.ReverifyAccount). Self-contained, no imports.

/** Whether the account confirms changes with its password; assumed until GET /me says otherwise. */
export function hasAccountPassword(profile: { has_password?: boolean } | undefined): boolean {
  return profile?.has_password !== false
}

/** Said where the account password would be asked for. */
export const REAUTH_NOTE =
  'No password is asked for here: this works within 10 minutes of signing in. Signed in earlier? Sign out and in again first.'
