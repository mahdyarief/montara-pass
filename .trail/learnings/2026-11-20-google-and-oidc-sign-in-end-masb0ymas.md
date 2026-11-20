---
title: "Google and OIDC sign-in end on each app's /auth/callback, with TOTP or a passkey as the second step"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 27, tokens: 324640 }
id: l-28255b83
scope: repo
status: active
src: agent
---

## Decided
- web-ui signs in with Google and OIDC, admin-ui with OIDC only (Nov 20). An OIDC account works like a Google one: a verified email signs in to its account, a new email gets an account in the Cloud Edition only, and admin-ui admits only accounts that are already super users. This is not tera's promote-to-operator gate.
- With TOTP on, the second step is the code, or one of the account's passkeys in its place, for every sign-in that stops at the TOTP step.
- One OIDC client, two Authula providers: `oidc` calls back on AUTH_BASE_URL (web-ui) and `oidc-admin` on ADMIN_BASE_URL. Each app proxies /api on its own origin, so its flow and session cookies must stay there.
- `redirect_to` is the path `/auth/callback`. Authula accepts any relative path, and the browser resolves it on the origin the callback came in on, so neither app needs to be in TrustedOrigins.

## Tried and ruled out
- Leaving `sessionAuthOptional` on `/oauth2/*`: a sign-in made over a live session cookie becomes an Authula Link and attaches the provider account to whoever is signed in. The integration test fails with a 409 account conflict when it is put back.
- An after hook at Order 30 for a failed callback: Authula's after-hook loop stops after the first hook once the handler has set Handled. It runs as a HookOnComplete hook instead, which writes its own 302.

## Watch out
- Authula's TOTP intercept answers a redirect callback with JSON `{"totp_redirect":true}` and status 200, and the router then sends Location with status 200, which no browser follows. `redirectToTOTPStep` (after hook, Order 6) turns it back into a 302 to `/auth/callback?totp=1`. The pending token stays in its HttpOnly cookie; `/totp/verify` and the passkey step accept the cookie with no X-TOTP-Token.
- Authula refuses (with a panic at boot) a plain-http provider callback anywhere but localhost, so flag.go rejects an http ADMIN_BASE_URL first.
- In admin-ui, a route with validateSearch narrows every untyped `LinkProps` search (RowLink), so the admin callback reads its query from `location`.
- An account made through Google or OIDC has no account password, and turning TOTP on asks for one.

In the code:
- apps/api/cmd/api/oidc.go (discovery), authula.go (providers, mapping, redirectToTOTPStep, redirectFailedCallback, /sign-in-options), passkey.go (/passkey/second-factor/{options,verify})
- apps/api/cmd/api/oidc_flow_test.go: fake provider, run inside TestIntegration with TEST_DB_DSN
- web-ui and admin-ui: lib/auth/redirect-auth.ts, routes/auth/callback; packages/shared/src/auth/redirect.ts
