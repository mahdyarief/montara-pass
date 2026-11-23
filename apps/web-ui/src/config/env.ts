/**
 * Client-side environment variables. This app is a Vite SPA: Vite inlines
 * the vars prefixed with VITE_ into the bundle at build time.
 */
// The bundle calls the API on its own origin: API_PUBLIC_URL from /config.js
// (set by nginx at container start), else VITE_API_URL from .env (only for
// development, http://localhost:8080), else the page's own origin.
const runtimeApiUrl = (window as { API_PUBLIC_URL?: string }).API_PUBLIC_URL

export const env = {
  VITE_API_URL: runtimeApiUrl || import.meta.env.VITE_API_URL || window.location.origin,
  VITE_APP_NAME: import.meta.env.VITE_APP_NAME || 'Montara Pass',
  // Cloudflare Turnstile on sign-up and password reset; empty renders none.
  // The API checks it only when it has TURNSTILE_SECRET.
  VITE_TURNSTILE_SITE_KEY: (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? '',
}
