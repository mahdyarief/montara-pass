---
title: Each app has its own fixed port so dev servers and containers never collide
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 8, tokens: 51594 }
id: l-2bd0ff9b
scope: repo
status: active
src: agent
touches:
  - apps/admin-ui/src/routes/sign-in/index.tsx
  - apps/api/.env.example
  - apps/api/cmd/api/authula.go
  - apps/api/cmd/api/extension_signin.go
  - apps/api/cmd/api/extension_signin_test.go
  - apps/api/cmd/api/flag.go
  - apps/api/cmd/api/flag_test.go
  - apps/api/cmd/api/integration_test.go
  - apps/api/cmd/api/oidc_flow_test.go
  - apps/api/cmd/api/password_login_test.go
---

## Decided
- The user set the ports on Nov 20: main-web 5173, web-ui 3000, admin-ui 3001, docs 5174, and the API stays on 8080. The web-ui and admin-ui images listen on the same port as their dev servers, so nothing collides.

## Watch out
- A Dokploy domain points at a container port. The web-ui domain must use 3000 and the admin-ui domain 3001, or the site fails after a redeploy.
- The extension's development build points its web app at localhost:3000. 5173 is main-web now.

In the code:
- apps/web-ui/vite.config.ts, apps/admin-ui/vite.config.ts (server + preview, strictPort), apps/main-web/package.json and apps/docs/package.json (--port)
- apps/{web-ui,admin-ui}/deploy/Dockerfile (EXPOSE, HEALTHCHECK), deploy/nginx/default.conf.template (listen), deploy/docker-compose.yml (expose)
- apps/extension/wxt.config.ts, apps/extension/.env.example
