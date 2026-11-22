/**
 * Client-side environment variables. This app is a Vite SPA: Vite inlines
 * the vars prefixed with VITE_ into the bundle at build time.
 */
// The shipped image serves this bundle on its own domain and calls the API
// cross-origin on its own origin (VITE_API_URL baked at build); the dev
// server proxies /v1 instead, so an empty VITE_API_URL means "same as the page".
export const env = {
  VITE_API_URL: import.meta.env.VITE_API_URL || window.location.origin,
  VITE_APP_NAME: import.meta.env.VITE_APP_NAME || 'Montara Pass',
  // Cloudflare Turnstile on sign-up and password reset; empty renders none.
  // The API checks it only when it has TURNSTILE_SECRET.
  VITE_TURNSTILE_SITE_KEY: (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? '',
}
