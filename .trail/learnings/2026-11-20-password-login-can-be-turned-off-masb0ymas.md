---
title: "Password login can be turned off, and accounts without a password confirm account changes by a sign-in in the last 10 minutes"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 10, tokens: 114373 }
id: l-b27cd563
scope: repo
status: active
src: agent
touches:
  - apps/api/cmd/api/authula.go
  - apps/api/cmd/api/routes.go
  - apps/api/cmd/api/integration_test.go
  - apps/web-ui/src/components/block/auth/register-form.tsx
  - apps/api/internal/handlers/common.go
---

## Decided
- The user asked for a switch that leaves Google, OIDC and passkeys as the only ways in (Nov 20): DISABLE_PASSWORD_LOGIN. OIDC_DISABLE_PASSWORD_LOGIN stays as the OIDC-only alias. Both close every route under email-password and magic-link with a 404. The API refuses to start without Google or OIDC configured.
- Accounts made with Google or OIDC have no account password. Turning TOTP on or off, changing the email, adding a passkey and changing the master password all asked for one, so those accounts could never add a passkey. The user chose a recent sign-in instead: the current session must be under 10 minutes old, otherwise 403 "sign in again to confirm this change". Accounts with a password are still asked for it, and turning TOTP off still takes a code.
- GET /me answers has_password, so the web app and the extension hide the password field for such accounts.

## Tried and ruled out
- Leaving it as a flag only: accounts without a password could not add a passkey, which is one of the ways in the flag keeps.

## Watch out
- The password is optional in those request bodies now, so a missing password is a 403 from the check, not a 422 from validation.
- Freshness is the session's created_at. Refreshing a token keeps the session, so a stolen refresh token stays stale. Anything that makes a new session without real sign-in would bypass this.

In the code:
- apps/api/internal/handlers/common.go (ReverifyAccount, FreshSignIn, HasAccountPassword), cmd/api/authula.go (requirePassword, addHasPasswordToMe), handlers/passkey.go, handlers/key.go, cmd/api/routes.go (404 guard), flag.go / config.go (DISABLE_PASSWORD_LOGIN)
- cmd/api/password_login_test.go (passwordlessFlow, from oidcFlow)
- packages/shared/src/auth/reauth.ts, web-ui security/two-factor.tsx, security/passkeys.tsx, profile/*, auth/register-form.tsx; extension popup/views/two-factor.tsx, settings.tsx
