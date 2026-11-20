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
    // Empty means "same origin as the page": the dev server proxies /api.
    // Set it for a split-origin deploy, and list this app's origin in the
    // API's CORS_ALLOWED_ORIGINS.
    VITE_API_URL: z.url().default(''),
  },
  runtimeEnv: import.meta.env,
  emptyStringAsUndefined: true,
})
