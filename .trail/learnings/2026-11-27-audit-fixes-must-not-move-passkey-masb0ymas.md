---
title: Audit fixes must not move passkey consent to a popup window or make Firefox inline fill open a tab
author: Masb0ymas
date: 2026-11-27
branch: dev
cost: { minutes: 7, tokens: 129662 }
id: l-8ece9a40
scope: repo
status: active
src: agent
touches:
  - apps/extension/src/entrypoints/content.ts
  - apps/extension/src/lib/passkey-ceremony.ts
  - apps/extension/src/passkey/main.tsx
  - apps/extension/src/inline/main.tsx
  - audits/SECURITY_ISSUES.md
  - apps/extension/src/lib/visibility.ts
---

## Decided
The user confirmed it a second time (Nov 27): passkey consent stays as the corner iframe in the page, and Firefox inline fill stays in the page. SEC-27 in the audit is marked as accepted risk for this reason.
The threat: the page puts a popover, modal dialog or fullscreen element in the top layer after our host, with `pointer-events: none`. It covers our frame while clicks pass through, because elementFromPoint skips it. The guard records each such element the page opens after our last raise. On a click check, if one is still open, the click is rejected and our host is raised above it. The user's next click counts. This keeps the dialogs in the page, as the user wants.

## Tried and ruled out
The SEC-27 audit fix brought back `chrome.windows.create({type:'popup'})` for passkey.html and took it out of web_accessible_resources. The user reported the passkey dialog stopped showing in the page. The same fix made inline/main.tsx fail closed when IOv2 is missing. On Firefox (no IOv2) every click on a login in the inline or offer dialog opened the full vault tab and never filled.
Re-raising our host on a timer, or each time the page opens a popover: hidePopover/showPopover can move focus out of the frame. That would break typing in the save prompt on pages that use popovers for tooltips. Rejecting any open :modal/popover at all: login forms that live inside a modal dialog would never fill.

## Watch out
Hardening that does not move the dialog is fine to keep: scale/translate/rotate/zoom checks in visibility.ts and content.ts readStyle, SETTLE_MS on passkey clicks, and cancelling passkey ceremonies on sign-out or account switch.

In the code: apps/extension/src/lib/passkey-ceremony.ts (passkey:mount, cancelAllPasskeyCeremonies), apps/extension/src/passkey/main.tsx, apps/extension/src/inline/main.tsx isFrameVisuallyClear, apps/extension/src/lib/security-hardening.test.ts, audits/SECURITY_ISSUES.md SEC-27.
beforetoggle is not composed, so a popover opened inside a shadow root is not seen. Chromium covers that with IOv2 in the frame. Firefox has no IOv2, so that case is the accepted residual risk in SEC-27.

In the code: watchTopLayer in apps/extension/src/lib/visibility.ts, checkVisibleNow and raise in apps/extension/src/entrypoints/content.ts, apps/extension/src/lib/frame-visibility.ts (IOv2 shared by inline.html and passkey.html).
