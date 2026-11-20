---
title: "The extension signs in with Google and OIDC through the browser's identity window, and only extensions in EXTENSION_IDS get the result"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 7, tokens: 68374 }
id: l-8057050a
scope: repo
status: active
replaces: l-8081c028
src: agent
touches:
  - apps/api/cmd/api/extension_signin.go
  - deploy/docker-compose.yml
  - packages/shared/src/auth/redirect.ts
---

## Decided
- The user asked for Google and OIDC sign-in in the browser extension (Nov 20). It uses identity.launchWebAuthFlow in Chrome, Edge and Firefox. Safari and Firefox for Android have no identity window, so the buttons are hidden.
- The whole round trip runs as navigations in the identity window, authorize included. Authula's flow cookies then live in that window's cookie jar. `GET /oauth2/authorize/{p}?mode=redirect` answers 302 to the provider instead of JSON.
- The callback writes `#access_token&refresh_token`, or `#totp_token` when TOTP is on, into the extension's redirect URL. The browser intercepts that URL and never loads it. The session and TOTP cookies are removed, and the 302 is `no-store`.
- The user chose an allowlist (`EXTENSION_IDS`) over trusting every extension. Any extension can open the identity window, and it can do so without a prompt when the provider is already signed in to. Trusting every redirect would hand account tokens to an extension that asked only for `identity`.
  - A Chrome or Edge ID comes back to `<id>.chromiumapp.org`.
  - A Firefox add-on ID comes back to the SHA-1 hex of the ID under `extensions.allizom.org`.
  - Empty means the default: the published Firefox add-ons. The Chrome Web Store ID has to be added.
  - An extension that is not allowed gets only `?error=extension not allowed`.
- The background script runs the flow, because the identity window closes the popup. The result waits in storage.session for at most 5 minutes, and sign-in and sign-out clear it.

## Tried and ruled out
- Wildcard `*.chromiumapp.org` / `*.extensions.allizom.org` in TrustedOrigins: replaced by the allowlist after review, for the reason above.
- A one-time code exchange instead of tokens in the fragment: more code, and the fragment is never fetched.
- launchWebAuthFlow from the popup: the popup closes when the window takes focus.

## Watch out
- TrustedOrigins also covers Authula's email callback_url checks. Allowed extension hosts are accepted there too, but those hosts do not resolve.
- A failed callback does not say where it was going, so authorize sets `montara_ext_return` for the failure redirect. A failed authorize reads `redirect_to` from its own query.
- An unpacked Chrome build has its own ID. Add it to EXTENSION_IDS to try one.
- The Firefox hash follows Firefox's ext-identity (SHA-1 of the add-on ID). Check it once against `browser.identity.getRedirectURL()`.
- Not tested yet: whether Chrome's service worker or Firefox's event page survives a sign-in that takes minutes at the provider.

In the code:
- apps/api/cmd/api/extension_signin.go (+ _test.go, extensionFlow called from oidcFlow), authula.go (TrustedOrigins, hooks, redirectFailure), flag.go / config.go (EXTENSION_IDS), .env.example files, deploy/docker-compose.yml
- apps/extension/src/lib/redirect-sign-in.ts (+ .check.ts), entrypoints/background.ts (`auth:redirect`), popup/views/sign-in.tsx, lib/session.ts (clearAllPending), wxt.config.ts (`identity`)
- packages/shared/src/auth/redirect.ts ('extension not allowed')
