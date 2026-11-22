---
title: "A passkey item is a login minus the password, kept as its own type"
author: Masb0ymas
date: 2026-11-22
branch: dev
cost: { minutes: 4, tokens: 67741 }
id: l-8b8154d0
scope: repo
status: active
src: agent
touches:
  - apps/extension/src/inline/main.tsx
  - packages/shared/src/constants/vault.ts
---

item type `passkey` holds name/username/url/notes like a login and may carry
secret.passkey (the ES256 credential the extension makes when a site calls
navigator.credentials.create). The extension now saves such items as
type 'passkey' (inline/main.tsx createItem); before, they were type 'login'
with no password. The WebAuthn lookup in inline/main.tsx scans every item's
secret.passkey by rpId regardless of type, so signing keeps working; password
autofill stays gated on type==='login' (fillsSite callers). Editing a passkey
item in a form keeps the credential because keepUnedited merges fields the
form does not set.
