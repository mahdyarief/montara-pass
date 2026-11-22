---
title: "Each app ships its own image, and the web app's nginx proxies the API so the browser keeps one origin"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 16, tokens: 180611 }
id: l-3527e39b
scope: repo
status: active
src: agent
touches:
  - deploy/docker-compose.yml
  - ".github/workflows/release.yml"
---

## Decided
- The user split the single image (API serving the built web app) into one image per app, laid out like tera-router-provider: apps/<app>/deploy/Dockerfile, a release matrix per app, a compose stack of api, web-ui and admin-ui (Nov 20).
- Unlike tera, whose UIs call the API cross-origin, the web-ui (and admin-ui) nginx proxies /api to the api container (API_UPSTREAM). The browser sees one origin, so the session cookie, the CSRF check (Origin vs Host, Sec-Fetch-Site), passkeys and the auth-email links built from AUTH_BASE_URL keep working with no CORS and no new settings.
- The API answers only under /api now; its own CSP is default-src 'none'. The web app's CSP and the other headers helmet used to send moved to nginx.

## Watch out
- nginx must send Host $host to the API (CSRF fallback compares Origin with Host) and allow bodies up to 4 MB (client_max_body_size; nginx's default 1 MB would refuse import batches).
- HSTS is sent only when X-Forwarded-Proto is https, as helmet did.
- The API and web-ui images must be built with the same EDITION. Dokploy's domain moves from the old `server` service to `web-ui`, port 8080.
- The page CSP still allows scripts from 'self' only, so the Cloudflare Turnstile widget script (challenges.cloudflare.com) is blocked, as it was when the API served the page.

In the code:
- apps/api/deploy/Dockerfile (context apps/api, apps/api/.dockerignore), apps/web-ui/deploy/{Dockerfile,nginx/}, apps/admin-ui/deploy/
- deploy/docker-compose.yml, .github/workflows/release.yml (images montara-pass/api, api-community, web-ui, web-ui-community, admin-ui)
- Go module renamed montara-pass/server -> montara-pass/api
