---
title: "Vault export files are sealed with a passphrase, and import goes through one bulk endpoint"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 7, tokens: 223969 }
id: l-6148bfd5
scope: repo
status: active
replaces: l-efcd3c90
src: agent
touches:
  - packages/shared/src/vault-import.ts
  - apps/app/src/components/block/settings/transfer.tsx
---

## Decided
- Export and import run in the web app's Settings. Both ask for the master password again, then a passphrase and its confirmation (the user's request, Nov 20). The file is sealed like the vault key: Argon2id on the passphrase, AES-256-GCM on the export. The passphrase is not stored and cannot be recovered.
- Import goes through POST /api/v1/items/import (1 to 100 items, one transaction): the API allows 120 requests a minute, too few for one request per item.
- The extension only links to the web app's settings: an import can make folders, which live in the web app, and a file picker closes the popup.

## Tried and ruled out
- A plain JSON export guarded only by the master password: replaced by the passphrase-sealed file at the user's request.

## Watch out
- The file's Argon2id parameters are bounded when read (memory at most 1 GiB): a hostile file could otherwise stall the browser.
- Batches are capped at about 2 MB as well as 100 items (Fiber's 4 MB body limit). Import does not dedupe.

In the code:
- packages/shared/src/vault-export.ts (format, parseEnvelope), packages/shared/src/crypto/export.ts (sealExport, openExport), packages/shared/src/vault-import.ts
- check: node packages/shared/src/vault-export.check.ts
- apps/app/src/components/block/settings/transfer.tsx, TransferFormSchema in the shared vault schema
