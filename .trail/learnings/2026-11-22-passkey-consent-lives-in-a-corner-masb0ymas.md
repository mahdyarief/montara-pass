---
title: "Passkey consent lives in a corner iframe like the save prompt, not an OS window"
author: Masb0ymas
date: 2026-11-22
branch: dev
cost: { minutes: 4, tokens: 67741 }
id: l-68f02f1f
scope: repo
status: active
src: agent
touches:
  - apps/extension/src/entrypoints/content.ts
  - apps/extension/src/entrypoints/background.ts
  - apps/extension/src/lib/passkey-ceremony.ts
  - apps/extension/src/passkey/main.tsx
---

SEC-11 moved WebAuthn consent to a chrome.windows.create popup to escape page-DOM clickjacking. The user explicitly chose to revert it: the passkey consent (passkey.html) is framed in the page's top-right corner by content.ts's passkeyFrame — the same mount/resize/check machinery as saveFrame/offerFrame (top:16px right:16px min(340px...)). Mitigations kept: click.isTrusted, passkey:check -> isVisible (IOv2-hardened), tab-origin revalidation, token greeting, and the host popover renders above page content. background.ts coordinates via passkey:mount/passkey:answer on frameId 0; passkey-ceremony.ts has no windowId left. Firefox framing needs the inline/firefox shim, which is why background's frame:session port and frame:call/context gate now accept passkey.html senders too.
