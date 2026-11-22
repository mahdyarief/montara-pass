---
title: "Cloudflare Turnstile guards sign-up and signed-out password reset, never sign-in"
author: Masb0ymas
date: 2026-11-19
branch: dev
cost: { minutes: 5, tokens: 118728 }
id: l-dbbcd5f1
scope: repo
status: active
src: agent
touches:
  - apps/server/cmd/api/turnstile.go
  - apps/server/cmd/api/turnstile_test.go
  - apps/app/src/components/block/auth/use-turnstile.tsx
---

## Decided
Turnstile (site key 0x4AAAAAAGETW4kSKBhF63nO) gates POST sign-up and POST request-password-reset only. A signed-in reset (Settings' Profile tab) skips it. Both halves are optional: no TURNSTILE_SECRET means no server check, no VITE_TURNSTILE_SITE_KEY means no widget.

## Tried and ruled out
Gating sign-in: the extension signs in from its popup, a chrome-extension:// page Turnstile cannot run on, so a sign-in check would lock the extension out. Sign-in stays on the rate limits and IP blocks.

## Watch out
The token travels in the X-Turnstile-Token header, not the JSON body, so the body Authula parses stays unchanged. The header is in Authula's CORS AllowedHeaders. Tokens are single-use: the forms reset the widget after a failed request. The site key is baked in at build time, and the release workflow passes it to Cloud images only. Self-hosted domains are not on the widget.

In the code: apps/server/cmd/api/turnstile.go (requireTurnstile, turnstileActions), apps/app/src/components/block/auth/use-turnstile.tsx, TURNSTILE_SECRET / TURNSTILE_HOSTNAMES (default host of AUTH_BASE_URL).
