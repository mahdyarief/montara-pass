---
title: "Code two apps need moves to the shared package, with React libraries as peers and Tailwind classes left in the apps"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 23, tokens: 153036 }
id: l-6922217e
scope: repo
status: active
src: agent
touches:
  - apps/api/.dockerignore
  - apps/api/deploy/Dockerfile
  - apps/docs/content/docs/getting-started/docker.mdx
  - deploy/docker-compose.yml
  - apps/web-ui/src/lib/strength.ts
---

## Decided
- The user asked to move what the web app, the admin panel and the extension each carry a copy of into packages/shared (Nov 20). The scope agreed was pure logic plus React hooks and providers; the shadcn components and form/common blocks stay in each app. Where the copies differed, they were merged so no app changed behaviour or look.
- Shared React code lists react, @tanstack/react-form and @tanstack/react-query as peer dependencies. Every app pins the same versions and dedupes them in Vite/WXT: a second copy would give shared code a different form or query context than the app's.
- Tailwind classes never move into shared, because each app's Tailwind scans only its own sources. Shared gives the data (STRENGTH labels and bars), and the web app adds its colours in a local file.
- Token cookies stay per app (authAccessToken vs adminAccessToken): shared has createTokenStorage, and each app calls it with its own names.

## Tried and ruled out
- Sharing the shadcn UI components: not chosen this time. The two apps' twins differ in tokens and sizes, so one look would have to win.
- Sharing the API clients, env config, pagination hook, sign-out hook and auth guards: they differ on purpose (fetch vs axios vs chrome storage, router vs nuqs) or are about 20 lines tied to each app's router.

## Watch out
- Bumping @tanstack/react-query or react-form in one app only brings back a second copy. Check with: node -e "console.log(require('fs').realpathSync('node_modules/@tanstack/react-query'))" in each app.
- The package exports "./*" as src/*.ts, so shared React files are .ts (createElement instead of JSX).

In the code:
- packages/shared/src/react/{form-context,form,use-mobile,query-client}.ts, auth/token-storage.ts, item.ts, cn.ts, types/api.ts, constants/api.ts
- apps/web-ui/src/lib/strength.ts; components.json aliases.utils = @montara-pass/shared/cn
