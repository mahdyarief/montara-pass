---
title: "The admin panel takes the web app's sizes and frame, and only the frame grows with the display"
author: Masb0ymas
date: 2026-11-24
branch: dev
cost: { minutes: 33, tokens: 317327 }
id: l-c15b1380
scope: repo
status: active
src: agent
touches:
  - apps/web-ui/.impeccable/hook.cache.json
  - apps/api/cmd/api/integration_test.go
  - apps/api/cmd/api/routes.go
  - apps/api/cmd/api/routes_test.go
  - apps/api/internal/dtos/common.go
  - apps/api/internal/dtos/vault.go
  - apps/api/internal/dtos/vault_test.go
  - apps/api/internal/handlers/item.go
  - apps/api/internal/handlers/item_test.go
  - apps/api/internal/lib/constant/vault.go
---

## Decided
- On Nov 24 the user asked for the admin panel to match the web app's text sizes and page layout. The web app's look won: when the twins differ, admin-ui copies web-ui, not the other way round.
- Only the frame steps with --type-step (top bar, sidebar width and rows, controls sized by --control-h), as in web-ui. Page text and the 1200px column stay fixed. Admin-ui used to scale every text token and widen the column up to 2080px at 4K.
- The sidebar, button, dropdown menu and tooltip primitives, plus the top bar, nav item, sidebar shell and footer links, are copies of web-ui's files. The admin keeps its own sidebar cookie name (admin_sidebar_state).
- The page head follows web-ui's main pattern (22px name, 13px line, hairline 18px below) but leaves out the mono label above the title, because the top bar already names the group.

## Watch out
- Admin-ui's text-meta and text-label are fixed page sizes. The frame's stepped sizes are text-nav and text-nav-label (web-ui calls them text-meta and text-label). Copying a web-ui frame file into admin-ui means swapping text-meta for text-nav.
- A new size token must also go into packages/shared/src/cn.ts. If it isn't there, tailwind-merge reads it as a colour and drops either it or the colour class beside it.
- The admin's Security page is still its own design (sections and tables, not web-ui's method cards). Only its sizes match.

In the code:
- apps/admin-ui/src/styles.css (--type-step, --page-max, text-nav), components/layout/page.tsx (PAGE_CONTAINER), components/layout/sidebar/{layout,nav,nav-item,topbar,app-sidebar}.tsx
