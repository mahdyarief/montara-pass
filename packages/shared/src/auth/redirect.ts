// A sign-in that leaves for Google or an OIDC provider and comes back: the
// same in the web app and the admin panel. Self-contained, no imports.

/**
 * Where both apps finish a redirect sign-in (apps/api cmd/api/authula.go
 * redirectCallbackPath). A path: each app's provider calls back on that
 * app's own origin.
 */
export const REDIRECT_CALLBACK_PATH = '/auth/callback'

/** What the API sends back in ?error=, put the way a person reads it. */
const REDIRECT_ERRORS: Record<string, string> = {
  'no-access':
    'This account may not sign in this way. Ask an admin to add it, or sign in another way.',
  'authorization denied': 'The sign-in was cancelled at the provider.',
  'account conflict':
    'This email belongs to an account that signs in another way. Sign in with that, then try again.',
  'invalid request': 'The sign-in took too long or was opened in another tab. Start it again.',
  'provider request failed': 'The provider did not answer. Try again in a moment.',
  'provider not found': 'This way of signing in is not set up on this server.',
  'extension not allowed':
    "This server does not let this extension sign in this way. Its admin can add the extension's ID to EXTENSION_IDS.",
}

/** The ?error= a callback came back with, as a sentence. */
export function redirectErrorMessage(error: string): string {
  return REDIRECT_ERRORS[error] ?? 'The sign-in did not finish. Try again, or sign in another way.'
}
