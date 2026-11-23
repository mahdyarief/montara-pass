import { createEnv } from '@t3-oss/env-core'
import { z } from 'zod'

/*
 * Client-side environment variables. This app is a Vite SPA, so only vars
 * prefixed with VITE_ are inlined into the build.
 */
export const env = createEnv({
  clientPrefix: 'VITE_',
  client: {
    VITE_APP_NAME: z.string().default('Montara Pass Admin'),
    // The API's own origin: API_PUBLIC_URL from /config.js (set by nginx at
    // container start), else VITE_API_URL from .env (only for development,
    // http://localhost:8080). The panel calls it cross-origin, so its origin
    // must be in the API's CORS_ALLOWED_ORIGINS. Empty falls back to the
    // page's own.
    VITE_API_URL: z.url().default(''),
  },
  runtimeEnv: {
    ...import.meta.env,
    VITE_API_URL:
      (window as { API_PUBLIC_URL?: string }).API_PUBLIC_URL || import.meta.env.VITE_API_URL,
  },
  emptyStringAsUndefined: true,
})
