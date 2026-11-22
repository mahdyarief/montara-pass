---
title: "OIDC sign-in follows tera-router-provider: the admin panel's provider makes operators, and a gate decides new accounts"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 7, tokens: 842757 }
id: l-373aca4b
scope: repo
status: active
replaces: l-28255b83
src: agent
---

## Decided
- The user asked for tera-router-provider's OIDC handling (Nov 20). This replaces "admin-ui admits only existing super users".
  - Signing in through the admin panel's provider (`oidc-admin`) makes the account a super user, so Pocket ID's allowed groups decide who the admins are.
  - The web app's provider (`oidc`) stays a plain sign-in.
- The gate (`oidcGate`) runs on both OIDC providers. A new email is kept only with OIDC_AUTO_PROVISION and, with OIDC_REQUIRE_EMAIL_VERIFIED, a verified email; otherwise the account just made is deleted in Authula and in public.users, and the callback goes to `?error=no-access`.
- OIDC_DISABLE_PASSWORD_LOGIN makes `/email-password/*` answer 404 (a route guard, so the seeder keeps the plugin), `sign-in-options` answers `password: false`, and both apps hide the form.
- OIDC_REDIRECT_URL overrides the web app's callback behind a proxy. admin-ui reads `GET /api/v1/me/role`.
- Unchanged from before: each app finishes on its own origin (`/auth/callback`), and TOTP or a passkey is the second step.

## Tried and ruled out
- The gate at Order 5, as in tera: here the TOTP intercept is also 5 and removes auth success, so the gate would be skipped for TOTP users. It runs at Order 4 instead, and a refusal also stops the TOTP step.
- `sessionAuthOptional` on `/oauth2/*`: a sign-in over a live session becomes an Authula Link (409 in the test).

## Watch out
- Promotion happens at the callback, before the TOTP step is answered. The session still needs the second step.
- A refused new user may already have a billing customer, because saveCustomer runs on create.
- Hooks: after hooks stop at the first one once a handler failed, which is why the failed-callback redirect is a HookOnComplete. The TOTP intercept's JSON on a redirect callback is turned back into `?totp=1` by redirectToTOTPStep.

In the code:
- apps/api/cmd/api/oidc.go (discovery, oidcGate, createdUsers, refuseOIDCSignIn), authula.go (providers, gates at Order 4, sign-in-options), routes.go (password guard), config.go (ConfigOIDC, PasswordLogin)
- apps/api/cmd/api/oidc_flow_test.go (fake provider: promotion, auto-provision off, unverified, SSO only)
