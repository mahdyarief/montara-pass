---
title: "The UI images read the API's origin at container start, not at build"
author: Masb0ymas
date: 2026-11-23
branch: dev
cost: { minutes: 9, tokens: 110768 }
id: l-39d1ee28
scope: repo
status: active
src: agent
touches:
  - apps/web-ui/src/config/env.ts
  - apps/admin-ui/src/config/env.ts
  - deploy/docker-compose.yml
---

## Decided
On Nov 23 the user chose to make the API origin of the web app and the admin panel a runtime setting: API_PUBLIC_URL on the container. VITE_API_URL stays only as the development fallback in .env (http://localhost:8080). One prebuilt image (cloud or community) now works on any domain without a rebuild.

Why: the release workflow baked the Cloud origin (https://api.montarapass.com) into every UI image, community/web included, so a self-hosted community/web:v2.16.0 with API_PUBLIC_URL set still called the Cloud API. Back then API_PUBLIC_URL only fed the CSP's connect-src.

## Watch out
- Every UI container must get API_PUBLIC_URL. Unset, the bundle calls the page's own origin.
- The nginx entrypoint's envsubst leaves an undefined ${API_PUBLIC_URL} in place, and nginx then fails with `unknown "api_public_url" variable`. The Dockerfiles default it to "" so the image still starts.
- /config.js has to be an external script: the CSP's script-src does not allow inline scripts.

In the code:
- apps/{web-ui,admin-ui}/deploy/nginx/default.conf.template: `location = /config.js` returns `window.API_PUBLIC_URL = "$api_origin";`
- apps/{web-ui,admin-ui}/index.html loads /config.js before the module bundle; public/config.js is an empty stand-in for development
- apps/web-ui/src/config/env.ts and apps/admin-ui/src/config/env.ts: window.API_PUBLIC_URL, then VITE_API_URL, then the page's origin
- release.yml and deploy/docker-compose.yml pass no VITE_API_URL build-arg
