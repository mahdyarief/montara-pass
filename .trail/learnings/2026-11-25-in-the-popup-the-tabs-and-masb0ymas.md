---
title: "In the popup, the tabs and the sort bar stay pinned while the logins for this site scroll away"
author: Masb0ymas
date: 2026-11-25
branch: dev
cost: { minutes: 4, tokens: 59897 }
id: l-8b10694d
scope: repo
status: active
src: agent
touches:
  - apps/extension/src/popup/views/items.tsx
  - apps/extension/src/popup/styles.css
---

## Decided
The user wanted the popup's Vault/Authenticator tabs through "Sort by name" pinned on scroll. The "For <site>" fill section sits between them. The user chose to let that section scroll away under the tabs, with the sort bar then pinning right below the tabs. This keeps about 430px for the list.

## Tried and ruled out
Pinning tabs, fill section and sort bar together, with the fill card made slimmer. It would pin about 130 to 185px of a 492px sheet. The fill card is in view when the popup opens anyway.

## Watch out
- `.list-head` is already taken by the full tab's column head (monospace, border-bottom). Reusing the name broke the popup tabs, so the popup's band is `.tabs-band`.
- The sort bar pins at `top: var(--tabs-band)` (58px). The band's height is fixed to the same variable. If the tabs' size or padding changes, update `--tabs-band`, or a strip of rows shows between the tabs and the sort bar.

In the code: apps/extension/src/popup/views/items.tsx (`.tabs-band` wrapper around the tablist), apps/extension/src/popup/styles.css (`.panel` --tabs-band and scroll-padding-top, `.tabs-band`, sticky `.list-bar` with its hairline).
