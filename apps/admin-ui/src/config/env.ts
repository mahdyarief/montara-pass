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
    // The API's own origin, baked in at build (http://localhost:8080 in
    // development); the panel calls it cross-origin, so its origin must be
    // in the API's CORS_ALLOWED_ORIGINS. Empty falls back to the page's own.
    VITE_API_URL: z.url().default(''),
  },
  runtimeEnv: import.meta.env,
  emptyStringAsUndefined: true,
})
