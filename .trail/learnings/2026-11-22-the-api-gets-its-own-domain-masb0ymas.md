---
title: "The API gets its own domain (api.); the UIs and extension call it cross-origin, nothing proxies /api"
author: Masb0ymas
date: 2026-11-22
branch: dev
cost: { minutes: 4, tokens: 67741 }
id: l-aa725307
scope: repo
status: active
replaces: l-3527e39b
src: agent
touches:
  - packages/shared/src/password.ts
  - apps/web-ui/src/components/block/profile/profile.tsx
  - apps/web-ui/src/lib/auth/email-auth.ts
  - apps/web-ui/src/lib/auth/passkey-auth.ts
  - apps/web-ui/src/lib/auth/redirect-auth.ts
  - apps/web-ui/src/lib/auth/sign-in-method.ts
  - apps/admin-ui/src/lib/auth/redirect-auth.ts
  - apps/admin-ui/src/routes/sign-in/index.tsx
  - apps/api/.env.example
  - apps/api/cmd/api/authula.go
---

## Decided
On Nov 22 the user moved every client onto the API's own origin: api.montarapass.com. web-ui and admin-ui are static-only nginx sites with the API URL baked in as VITE_API_URL at build time; the extension's production default is api.montarapass.com. No service proxies /api anymore — API_UPSTREAM, the /api/ location blocks and the 15-check-api-upstream.sh scripts are gone.

## Watch out
- AUTH_BASE_URL must be the API's origin (email links, Google/OIDC callbacks, webhooks land on it), which flips its derived defaults: set PASSKEY_RP_ID (montarapass.com), TURNSTILE_HOSTNAMES (the app's host) and BORDERPAY_RETURN_URL (an app route) explicitly.
- CORS_ALLOWED_ORIGINS is now required: the CrossOrigin middleware refuses same-site sibling-subdomain writes whose Origin is not listed.
- Each UI's CSP needs connect-src 'self' <api origin>: it is injected via `set $api_origin "${API_PUBLIC_URL}"` in default.conf.template (envsubst), because the per-location security-headers.conf snippet cannot be templated.
- The admin panel's OIDC callback moved to the API origin (oauth2Callback(authConfig.BaseURL, ...) in authula.go); ADMIN_BASE_URL now only enables admin OIDC.
- Bearer tokens are the session, not cookies, so cross-origin needs no credentials mode.

In the code: deploy/docker-compose.yml and .env.example (API_PUBLIC_URL feeds AUTH_BASE_URL + both VITE_API_URL args), apps/*/deploy/nginx/*, apps/api/cmd/api/authula.go, oidc.go, flag.go, apps/extension/wxt.config.ts.
