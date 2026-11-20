---
title: "The workspace runs on Bun, and commits block a file that grows past 5,000 tokens"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 7, tokens: 89473 }
id: l-0247cf7d
scope: repo
status: active
replaces: l-d36b81b0
src: agent
touches:
  - package.json
  - apps/api/package.json
  - scripts/sync-versions.mjs
---

## Decided
- The user moved the workspace from pnpm to Bun (Nov 20).
  - `workspaces` and `overrides` are in package.json. Bun takes pnpm's version-scoped keys such as `zod@<4.6.6`.
  - Packages allowed to run install scripts are listed in `trustedDependencies`.
  - bunfig.toml holds the one-day `minimumReleaseAge` that pnpm 11 applied by default, with `cf` excluded, plus `linker = "isolated"` (as pnpm laid it out, and as tera-router-provider does). bunfig.toml also says why each override exists.
  - Root scripts use `bun run --filter`, the hooks call `bun` and `bunx`, the UI images use oven/bun, and CI uses oven-sh/setup-bun with `bun-version-file: package.json`.
- The scripts in scripts/ are .mts files on Node APIs (node:fs, node:child_process). Bun runs them, and Node can too.
  - The pre-commit hook blocks a staged file that is new or crosses 5,000 tokens (bytes / 4).
  - sync-versions covers packages/* too.

## Watch out
- The isolated linker makes two copies of @tanstack/react-form, because its optional peer @tanstack/react-start resolves differently per app. The Vite/WXT `dedupe` puts one copy in each bundle, and react and react-query are single copies on disk.
- A frozen `bun install --filter` in the UI images needs every workspace package.json. The root .dockerignore therefore keeps `apps/api/package.json`, and the Dockerfiles copy all manifests.
- Husky runs a hook with `sh -e`. Test a hook with `sh -e .husky/pre-commit`: plain `sh` carries on after a failing step.
- patches/deepmerge@4.3.1.patch is not applied: it was not under pnpm either.

In the code:
- package.json (workspaces, overrides, trustedDependencies, packageManager bun@1.4.4), bunfig.toml, bun.lock
- scripts/{file-size-rules,check-file-size,check-file-size-all}.mts, scripts/sync-versions.mjs, .husky/
- apps/{web-ui,admin-ui}/deploy/Dockerfile, .github/workflows/release*.yml, security-audit.yml (bun audit --prod)
