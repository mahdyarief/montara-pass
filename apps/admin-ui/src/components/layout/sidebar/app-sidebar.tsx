import { Link } from '@tanstack/react-router'

import { Sidebar, SidebarContent, SidebarHeader, SidebarRail } from '@/components/ui/sidebar'
import { env } from '@/config/env'

import NavMain from './nav-main'
import NavSecondary from './nav-secondary'

/**
 * The sidebar, folding to a rail of icons. Its head is as tall as the top bar
 * and shares its rule, so the two read as one line across the page.
 */
export default function AppSidebar(props: React.ComponentProps<typeof Sidebar>) {
  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader className="border-sidebar-border h-(--topbar-h) flex-row items-center border-b px-4 py-0 group-data-[collapsible=icon]:px-2">
        <Link to="/dashboard" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-sm">
          <img
            src="/static/logo-128.png"
            alt=""
            width={32}
            height={32}
            className="size-8 shrink-0"
          />
          <span className="text-foreground truncate text-sm font-semibold tracking-[-0.01em] group-data-[collapsible=icon]:hidden">
            {env.VITE_APP_NAME}
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent className="gap-4 px-2.5 pt-2 pb-4 group-data-[collapsible=icon]:px-2">
        <NavMain />
        <NavSecondary />
      </SidebarContent>
      {/* Drag handle for a pointer; the header's trigger already names the action. */}
      <SidebarRail aria-hidden="true" tabIndex={-1} />
    </Sidebar>
  )
}
