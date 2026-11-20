---
title: "Vault import and export run in the web app, through one bulk import endpoint"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 9, tokens: 144478 }
id: l-efcd3c90
scope: repo
status: active
src: agent
touches:
  - apps/server/internal/dtos/vault_test.go
  - packages/shared/src/vault-export.ts
  - packages/shared/src/vault-import.ts
  - packages/shared/src/vault-export.check.ts
  - apps/app/src/components/block/settings/transfer.tsx
  - apps/extension/src/popup/views/settings.tsx
  - apps/server/cmd/api/integration_test.go
  - apps/server/internal/dtos/vault.go
---

## Decided
- Export and import of a Montara Pass file are done in the browser: export decrypts the live items the account can read (its own and those shared with it; not the trash) into a plain JSON file; import validates the file, makes any folders missing by name, encrypts each item under a new item key and sends them in batches.
- A bulk endpoint, POST /api/v1/items/import (1 to 100 items, one transaction), because the API rate limit is 120 requests a minute: one POST per item stalls a large vault for minutes.
- Export asks for the master password again (unlockVault) and warns the file is not encrypted: an unlocked vault left on screen should not hand over every password.
- The extension gets only a link row in Settings to the web app's /settings, like folders: an import can create folders (managed only in the web app), and a file picker opened from the toolbar popup closes the popup.

## Tried and ruled out
- One POST /api/v1/items per imported item: hits the 120/min limit.

## Watch out
- Fiber's default body limit is 4 MB and one item's encrypted_data can be 64 KB, so the client also caps a batch at about 2 MB, not just 100 items.
- Import does not dedupe: the same file imported twice gives two copies. Sharing is not carried over.
- The format module must stay self-contained (zod and type imports only) so its node self-check can load it.

In the code:
- packages/shared/src/vault-export.ts (format, buildExport, parseExport), check: node packages/shared/src/vault-export.check.ts
- packages/shared/src/vault-import.ts (importVault, BATCH_ITEMS=100, BATCH_BYTES=2 MB)
- apps/server/internal/dtos/vault.go ItemImportBody.CheckItems (maxImportItems=100), repositories/item.go Insert(...items)
- apps/app/src/components/block/settings/transfer.tsx
