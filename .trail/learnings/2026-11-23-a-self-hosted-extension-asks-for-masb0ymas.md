---
title: A self-hosted extension asks for both the API URL and the web app URL
author: Masb0ymas
date: 2026-11-23
branch: dev
cost: { minutes: 3, tokens: 71633 }
id: l-059ebd94
scope: repo
status: active
src: agent
touches:
  - apps/extension/src/lib/schemas.ts
  - apps/extension/src/popup/views/settings.tsx
  - apps/extension/src/lib/storage.ts
---

## Decided
The API now has its own origin, separate from the web app, and self-hosted servers do too. So the
extension's Self-hosted setting asks for two URLs: the server (API) and the web app. Profile, Open web
app, sign-up and forgot-password links all use the web app URL. Before this, self-hosted copied the API
URL into the web app URL, and those links opened the API.

## Tried and ruled out
Migrating old saved settings automatically (where the web app URL equals the API URL) was dropped. The
right web app URL for a self-hosted server can't be guessed. Users re-save once with Web app URL filled in.

## Watch out
Dev mode now does the same as Self-hosted (two URLs). It could be removed if the user agrees.
Extension tests use bun:test: run `bun test` in apps/extension. `vitest run` fails with "Cannot find package 'bun:test'".

In the code: originsOf in apps/extension/src/popup/views/settings.tsx, ServerFormSchema in
apps/extension/src/lib/schemas.ts, DEFAULT_SETTINGS in apps/extension/src/lib/storage.ts.
