---
title: "Root scripts run on plain Node as .mts, and commits block a file that grows past 5,000 tokens"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 2, tokens: 32234 }
id: l-d36b81b0
scope: repo
status: active
src: agent
touches:
  - apps/admin-ui/DESIGN.md
  - apps/admin-ui/components.json
  - apps/admin-ui/package.json
  - apps/admin-ui/src/components/block/billing/table.tsx
  - apps/admin-ui/src/components/block/common/empty-state.tsx
  - apps/admin-ui/src/components/block/common/person-cell.tsx
  - apps/admin-ui/src/components/block/common/react-table.tsx
  - apps/admin-ui/src/components/block/common/section-card.tsx
  - apps/admin-ui/src/components/block/common/simple-alert-scrollable-dialog-form.tsx
  - apps/admin-ui/src/components/block/common/status-badge.tsx
---

## Decided
- The file-size check came from another repo, written for Bun. This repo runs pnpm and Node, so the scripts use node:child_process and node:fs and are .mts: Node runs them as ES modules with types stripped, no build and no "type": "module" in the root package.json (Nov 20).
- The pre-commit hook blocks a staged file that is new, or that crosses 5,000 tokens (bytes / 4) in this commit. Files already over the limit can still take edits.
- sync-versions covers packages/* as well as apps/*. packages/shared had drifted to 2.2.1 while the root was 2.12.2.

## Watch out
- Add a path that nobody writes by hand (codegen, binaries, tool output) to IGNORED_PATHS. Don't bypass with --no-verify.
- `pnpm check:file-size --all` lists 17 files already over the limit, such as integration_test.go and the extension's styles.css. They don't block, but they're split candidates.

In the code:
- scripts/file-size-rules.mts, scripts/check-file-size.mts (staged), scripts/check-file-size-all.mts (working tree)
- .husky/pre-commit, package.json scripts check:file-size and sync-versions, .release-it.json after:bump = pnpm sync-versions
