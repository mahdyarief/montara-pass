---
title: "Authenticator tiles show a bundled provider logo when the name is known, else the site icon fetched like a login's"
author: Masb0ymas
date: 2026-11-24
branch: dev
cost: { minutes: 2, tokens: 28605 }
id: l-e133a665
scope: repo
status: active
src: agent
touches:
  - packages/shared/src/brands.ts
  - apps/web-ui/src/components/block/vault/item-tile.tsx
  - apps/extension/src/popup/item-tile.tsx
---

## Decided
- The user chose both sources. A known provider gets a bundled SVG logo, matched by the item name (whole name first, then the first word). It shows at once in the web app and the extension. Any other provider uses the site icon the extension fetches from the item's Website, as for logins.
- The user picked the logos from thesvg.org for Google, GitHub, Zoho, 1Password, AWS, Microsoft and Outlook. They are committed as files, with no icon package.
- Authenticator items keep a Website. A scanned QR fills it for a known provider. The popup's page scan uses the page origin and the page's icon.

## Tried and ruled out
- simple-icons: the user did not want the dependency. It also lacks Microsoft, Outlook and AWS.
- Fetched icon only: the web app cannot fetch another site's icon.
- Inline SVG: the thesvg files reuse gradient and clip-path ids like "a", which clash when several tiles are inlined on one page. They are drawn with <img> instead.

## Watch out
- An SVG in <img> cannot use currentColor. Dark marks (GitHub, 1Password, AWS) carry a <style> that turns them white under prefers-color-scheme: dark. Both apps theme by that media query.
- Vite inlines the small SVGs as data URLs and emits the large ones (Google, Outlook) as files. Under bun, an import of an .svg gives a file path, which is enough for the self-check.

In the code:
- packages/shared/src/brands.ts, brand-icons/*.svg, brands.check.ts
- item tiles: apps/web-ui/src/components/block/vault/item-tile.tsx, apps/extension/src/popup/item-tile.tsx
