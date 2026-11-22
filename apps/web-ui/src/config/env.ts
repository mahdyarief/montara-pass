/**
 * Client-side environment variables. This app is a Vite SPA: Vite inlines
 * the vars prefixed with VITE_ into the bundle at build time.
 */
// The bundle calls the API on its own origin, baked in as VITE_API_URL
// (http://localhost:8080 in development); empty falls back to the page's
// own origin.
export const env = {
  VITE_API_URL: import.meta.env.VITE_API_URL || window.location.origin,
  VITE_APP_NAME: import.meta.env.VITE_APP_NAME || 'Montara Pass',
  // Cloudflare Turnstile on sign-up and password reset; empty renders none.
  // The API checks it only when it has TURNSTILE_SECRET.
  VITE_TURNSTILE_SITE_KEY: (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? '',
}
