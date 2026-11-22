---
title: Admin/app session isolation via audience cookies + Origin
author: Masb0ymas
date: 2026-11-22
branch: dev
id: l-e1722e55
scope: repo
status: active
src: agent
touches:
  - apps/admin-ui/src/routes/(app)/route.tsx
  - apps/api/cmd/api/routes.go
  - apps/api/internal/config/config.go
  - apps/api/internal/middlewares/authorization.go
  - apps/extension/RELEASE_NOTES.md
---

Both session cookies live host-only on api.montarapass.com, so every browser request to the API carries both regardless of which UI made the call — a Domain=.montarapass.com cookie is NOT the mechanism. Fixed by audience cookies: authula.admin_session_token for the admin panel, authula.session_token for the app. config.SessionCookieFor picks the name from the Origin header (unforgeable by pages); sessionAudience middleware on /auth/* swaps the admin cookie in as the session_token Authula reads (hiding the app's) and renames every session cookie Authula issues — sign-in mints, sliding renewals, sign-out clears. The admin OIDC callback has no Origin (provider redirect) so it matches by path /oauth2/callback/oidc. cookieSession in middlewares/authorization.go reads the audience's cookie, so an app session never authenticates an admin-origin request; role check (m.SuperUser) remains the actual privilege boundary. Edge: Authula sign-out with no session 4xxs (ErrNoSessionToSignOut), so admin-ui route.tsx catches signOut() failure — it must not block redirect to sign-in. Also: fasthttp PeekAll joins all Set-Cookie lines into one '; ' string — iterate VisitAllCookie instead or browsers parse a malformed merged cookie.
