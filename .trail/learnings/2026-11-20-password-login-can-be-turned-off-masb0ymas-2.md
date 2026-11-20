---
title: "Password login can be turned off, and then every account confirms account changes by a sign-in in the last 10 minutes"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 3, tokens: 29523 }
id: l-edfa2f59
scope: repo
status: active
replaces: l-b27cd563
src: agent
touches:
  - apps/api/internal/handlers/common.go
---

## Decided
- The user asked for a switch that leaves Google, OIDC and passkeys as the only ways in (Nov 20): DISABLE_PASSWORD_LOGIN. OIDC_DISABLE_PASSWORD_LOGIN stays as the OIDC-only alias. Both answer 404 for everything under email-password and magic-link. The API refuses to start without Google or OIDC, and warns when the admin panel has no OIDC of its own (that needs OIDC_ISSUER and ADMIN_BASE_URL).
- Turning TOTP on or off, changing the email, adding a passkey and changing the master password asked for the account password. Accounts made with Google or OIDC have none. The user chose a recent sign-in instead: the current session must be under 10 minutes old, otherwise 403 "sign in again to confirm this change". Turning TOTP off still takes a code.
- While password login is off, accounts that do have a password confirm by a recent sign-in too, because no reset route is left for a password they forgot. GET /me has_password means "confirms with a password", so it is false for everyone then.
- Authula's connections run with timezone=UTC.

## Tried and ruled out
- Leaving it as a flag only: accounts without a password could not add a passkey.
- Asking password holders for the password while password login is off: they would be locked out of these changes for good once it is forgotten (review finding).

## Watch out
- Freshness is the session's created_at, in a timestamp column without a zone. On a database in another zone, NOW() is stored as local time and read as UTC, which made sessions look hours fresh or never fresh. Hence timezone=UTC, plus treating a sign-in more than a minute in the future as stale.
- Refreshing a token or calling POST /token keeps the same session, so a stolen refresh token stays stale. Every flow that makes a new session takes a real first factor.
- A missing password in those bodies is now a 403 from the check, not a 422.
- Open: verify-email is under the 404 guard too, so an unverified account has no way to verify while password login is off (this was already true with the OIDC flag).

In the code:
- apps/api/internal/handlers/common.go (ReverifyAccount, ConfirmsWithPassword, FreshSignIn), cmd/api/authula.go (authDSN timezone, requirePassword, addHasPasswordToMe), handlers/passkey.go, handlers/key.go, cmd/api/routes.go (404 guard), flag.go / config.go (DISABLE_PASSWORD_LOGIN, admin warning)
- cmd/api/password_login_test.go (passwordlessFlow, passwordHolderWithoutPasswordLogin, from oidcFlow)
- packages/shared/src/auth/reauth.ts, web-ui security/two-factor.tsx, security/passkeys.tsx, profile/*, auth/register-form.tsx, auth/login-form.tsx; extension popup/views/two-factor.tsx, settings.tsx, sign-in.tsx
