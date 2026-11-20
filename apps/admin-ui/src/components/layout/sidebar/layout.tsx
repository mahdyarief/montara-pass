import { useLocation } from '@tanstack/react-router'

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from '@/components/ui/breadcrumb'
import { Separator } from '@/components/ui/separator'
import {
  SIDEBAR_COOKIE_NAME,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'

import AppSidebar from './app-sidebar'
import { NAV } from './nav-main'
import UserMenu from './user-menu'
import UtcClock from './utc-clock'

/** The sidebar writes its state to a cookie; reading it back keeps a folded rail folded. */
const startsOpen = () => !document.cookie.split('; ').includes(`${SIDEBAR_COOKIE_NAME}=false`)

/**
 * The frame of every admin page: the sidebar, a top bar across the rest, and
 * the page under it. Only #app-main scrolls, so the bar stays put and the
 * scrollbar starts below it.
 */
export default function SidebarLayout({ children }: { children: React.ReactNode }) {
  const pathname = useLocation({ select: (location) => location.pathname })
  const current = NAV.find((item) => pathname.startsWith(item.url))

  return (
    <SidebarProvider
      defaultOpen={startsOpen()}
      // The rail holds names, so it grows with the type ramp: 240px at HD,
      // 312px at 4K, and the page column keeps the rest.
      style={{ '--sidebar-width': 'calc(15rem * var(--type-step))' } as React.CSSProperties}
    >
      <AppSidebar />
      {/* min-w-0: a wide table scrolls in its own box instead of widening the page. */}
      <SidebarInset className="h-svh min-w-0 overflow-hidden">
        {/* The sidebar holds a dozen links; a keyboard can go straight to the page. */}
        <a
          href="#app-main"
          className="bg-card text-foreground rounded-control sr-only text-meta font-medium focus-visible:not-sr-only focus-visible:fixed focus-visible:top-3 focus-visible:left-3 focus-visible:z-30 focus-visible:border focus-visible:px-3 focus-visible:py-2"
        >
          Skip to content
        </a>
        <header className="bg-sidebar border-sidebar-border z-20 flex h-(--topbar-h) shrink-0 items-center gap-3 border-b px-4 md:px-8">
          <div className="flex min-w-0 items-center">
            {/* Folds the sidebar to its rail (also ⌘B); on a phone it opens the drawer. */}
            <SidebarTrigger className="-ml-2 size-9" />
            {current && (
              <>
                {/* The button pads its icon by 8px; 4 more puts the rule 12px from the icon and the name. */}
                <Separator
                  orientation="vertical"
                  className="mr-3 ml-1 data-[orientation=vertical]:h-4"
                />
                <Breadcrumb className="min-w-0">
                  <BreadcrumbList>
                    <BreadcrumbItem>
                      <BreadcrumbPage>{current.title}</BreadcrumbPage>
                    </BreadcrumbItem>
                  </BreadcrumbList>
                </Breadcrumb>
              </>
            )}
          </div>
          <div className="ml-auto flex items-center gap-3">
            <UtcClock />
            <UserMenu />
          </div>
        </header>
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
