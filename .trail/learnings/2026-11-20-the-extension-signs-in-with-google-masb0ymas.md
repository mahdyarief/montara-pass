---
title: "The extension signs in with Google and OIDC through the browser's identity window, and the API hands the result back in the redirect's fragment"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 13, tokens: 196524 }
id: l-8081c028
scope: repo
status: active
src: agent
touches:
  - apps/api/cmd/api/extension_signin.go
  - apps/api/cmd/api/extension_signin_test.go
  - apps/extension/src/lib/redirect-sign-in.ts
  - apps/extension/src/lib/redirect-sign-in.check.ts
  - apps/web-ui/src/components/block/vault/vault-gate.tsx
  - apps/api/cmd/api/authula.go
---

## Decided
- The user asked for Google and OIDC sign-in in the browser extension (Nov 20). It uses identity.launchWebAuthFlow in Chrome, Edge and Firefox. Safari and Firefox for Android have no identity window, so the buttons are hidden by feature detection.
- The whole round trip runs as navigations in the identity window, authorize included. Authula's flow cookies (state, redirect_to, PKCE) are set and read in that window's cookie jar. A fetch from the popup would put them somewhere else.
- `GET /oauth2/authorize/{p}?mode=redirect` answers 302 to the provider instead of JSON `{auth_url}`.
- At the end of the callback, the API writes `#access_token&refresh_token`, or `#totp_token` when TOTP is on, into the extension's redirect URL. The browser intercepts that URL and never loads it. The session and TOTP cookies are removed, because the extension uses bearer tokens only.
- Any extension's identity redirect is trusted (`https://*.chromiumapp.org`, `https://*.extensions.allizom.org`), in TrustedOrigins but not in CORS. This matches isExtensionOrigin and the passkey origin rule. Account tokens alone do not open a vault.
- The background script runs the flow, because the identity window closes the popup. The end waits in storage.session (`redirect-sign-in`), and the popup reads it when it opens again.

## Tried and ruled out
- A one-time code exchange instead of tokens in the fragment: more code, and the fragment is never fetched.
- Calling launchWebAuthFlow from the popup: the popup closes when the window takes focus, and its promise dies with it.

## Watch out
- A failed callback does not say where it was going, and Authula's redirect cookie is HMAC-signed. The authorize step therefore also sets `montara_ext_return`, and redirectFailedCallback sends the failure there with `?error=`.
- The extension hooks run after hooks at Order 21: after the jwt mint (15) and addTokensToResponse (20). The OIDC gate's refusal (Order 4) sets Handled, so they never run for it. Its `?error=no-access` reaches the extension through RedirectURL anyway.
- The sender check in the background uses `sender.url` starting with `popup.html`, not `!sender.tab`. The full-tab view of the popup runs in a tab.

In the code:
- apps/api/cmd/api/extension_signin.go, authula.go (TrustedOrigins, hook registration, redirectFailedCallback), extension_signin_test.go (extensionFlow, called from oidcFlow)
- apps/extension/src/lib/redirect-sign-in.ts (+ .check.ts), src/entrypoints/background.ts (`auth:redirect`), src/popup/views/sign-in.tsx, wxt.config.ts (`identity` permission)
