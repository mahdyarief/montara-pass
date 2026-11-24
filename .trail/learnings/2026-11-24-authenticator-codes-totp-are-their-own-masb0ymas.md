---
title: "Authenticator codes (TOTP) are their own encrypted item type in the items table, not a separate table or a login field"
author: Masb0ymas
date: 2026-11-24
branch: dev
cost: { minutes: 13, tokens: 233754 }
id: l-f3ca07d6
scope: repo
status: active
src: agent
touches:
  - packages/shared/src/totp.ts
  - packages/shared/src/totp.check.ts
  - packages/shared/src/react/use-totp.ts
  - apps/web-ui/src/components/block/vault/totp.tsx
  - apps/api/internal/dtos/vault.go
  - apps/web-ui/src/components/block/vault/form.tsx
---

## Decided
- MFA/TOTP secrets are stored as a new item type `authenticator` in the existing `items` table. The secret lives in the client-encrypted item secret as `totp` (a canonical otpauth://totp/ URI). The server only sees ciphertext and the type.
- The user chose a dedicated type over a field on logins, so a login and its code are two separate items (like Google Authenticator entries).
- Codes are made in the browser (RFC 6238 over WebCrypto, no library). QR codes are decoded with jsqr.
- The extension popup reads the QR off the active tab with captureVisibleTab. The full-screen form takes an uploaded or pasted image. The web app also scans with the camera.

## Tried and ruled out
- A separate MFA table: it would rebuild item keys, sharing, revision, trash, folders, favorites, export/import and key rotation for nothing.
- A `totp` field on login items (Bitwarden-style): no migration needed, but the user wanted standalone authenticator entries with their own sidebar filter.
- BarcodeDetector instead of jsqr: Firefox and Chrome on Windows/Linux lack it.
- HOTP: refused, because its counter would drift with no way to resync.

## Watch out
- ItemSecretSchema strips unknown fields on decrypt and import, so a new secret field must be added there or it is silently lost.
- zod 4 `.pick()` throws on a schema with refinements. The cross-field check lives on ItemEditFormSchema, and the extension picks from the unrefined ItemEditFieldsSchema.
- `migrate down` rolls back every migration, not one step. Test a down file inside BEGIN/ROLLBACK instead.
- Scanning from the full-screen extension tab cannot capture another tab: captureVisibleTab only sees the active tab, which is the extension page itself.

In the code:
- apps/api/migrations/000013_add_authenticator_item_type.{up,down}.sql, itemTypePattern in apps/api/internal/dtos/vault.go
- packages/shared/src/totp.ts (+ totp.check.ts), qr-scan.ts, react/use-totp.ts
- apps/web-ui/src/components/block/vault/totp.tsx, apps/extension/src/popup/totp.tsx
