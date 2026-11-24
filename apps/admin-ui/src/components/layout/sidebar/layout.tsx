import { Link, useLocation } from '@tanstack/react-router'

import { SIDEBAR_COOKIE_NAME, SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { env } from '@/config/env'

import type { NavLinkRenderer } from './nav-item'

import AppSidebar from './app-sidebar'
import { GROUPS, NAV } from './nav'
import { LINKS_OUT } from './nav-secondary'
import Topbar from './topbar'
import UserMenu from './user-menu'
import UtcClock from './utc-clock'

/** The sidebar writes its state to a cookie; reading it back keeps a folded rail folded. */
const startsOpen = () => !document.cookie.split('; ').includes(`${SIDEBAR_COOKIE_NAME}=false`)

/** The router's Link, so a click moves within the page. */
const routerLink: NavLinkRenderer = ({ href, onClick, children }) => (
  <Link to={href} onClick={onClick}>
    {children}
  </Link>
)

/**
 * The frame of every admin page, the web app's own: the sidebar on the page
 * itself, a top bar across the rest that names the group and the page, and
 * the page on the sheet under it. Only #app-main scrolls, so the bar stays
 * put and the scrollbar starts below it.
 */
export default function SidebarLayout({ children }: { children: React.ReactNode }) {
  const pathname = useLocation({ select: (location) => location.pathname })
  const items = NAV.map((item) => ({ ...item, active: pathname.startsWith(item.url) }))
  const current = items.find((item) => item.active)

  return (
    <SidebarProvider
      defaultOpen={startsOpen()}
      className="h-svh min-h-0"
      // The rail holds names at the frame's step: it grows with the display.
      style={{ '--sidebar-width': 'calc(15rem * var(--type-step))' } as React.CSSProperties}
    >
      <AppSidebar
        brand={{ name: env.VITE_APP_NAME, logo: '/static/logo-128.png' }}
        groups={GROUPS}
        items={items}
        link={routerLink}
        home="/dashboard"
        secondary={LINKS_OUT}
      />
      {/* min-w-0: a wide table scrolls in its own box instead of widening the page. */}
      <SidebarInset className="bg-panel h-svh min-w-0 overflow-hidden">
        {/* The sidebar holds a dozen links; a keyboard can go straight to the page. */}
        <a
          href="#app-main"
          className="bg-card text-foreground rounded-control sr-only text-nav font-medium focus-visible:not-sr-only focus-visible:fixed focus-visible:top-3 focus-visible:left-3 focus-visible:z-30 focus-visible:border focus-visible:px-3 focus-visible:py-2"
        >
          Skip to content
        </a>
        <Topbar group={current?.group} title={current?.title ?? 'Dashboard'}>
          <UtcClock />
          <UserMenu />
        </Topbar>
        {/* main.tsx: scrollToTopSelectors resets it on navigation. */}
        <div
          id="app-main"
          data-scroll-restoration-id="app-main"
          // Focusable so the skip link lands the caret here, not on the next link.
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] focus:outline-none"
        >
          {/* A new element for each page, so each one arrives. */}
          <div key={pathname} className="page-in">
            {children}
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
