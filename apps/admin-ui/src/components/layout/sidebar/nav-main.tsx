import {
  IconLayoutDashboard,
  IconReceipt,
  IconRepeat,
  IconShieldLock,
  IconShoppingCart,
} from '@tabler/icons-react'
import { Link, useLocation } from '@tanstack/react-router'

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'

/** The sidebar's groups, in order; the first has no heading. */
const GROUPS = ['Overview', 'Billing', 'Access'] as const

/** The admin's pages, in the order the sidebar lists them. */
export const NAV = [
  { title: 'Dashboard', url: '/dashboard', icon: IconLayoutDashboard, group: 'Overview' },
  { title: 'Plans', url: '/plans', icon: IconReceipt, group: 'Billing' },
  { title: 'Subscriptions', url: '/subscriptions', icon: IconRepeat, group: 'Billing' },
  { title: 'Purchases', url: '/purchases', icon: IconShoppingCart, group: 'Billing' },
  { title: 'Security', url: '/security', icon: IconShieldLock, group: 'Access' },
] as const

/** Folded to the rail, each link keeps its name as a tooltip. */
export default function NavMain() {
  const pathname = useLocation({ select: (location) => location.pathname })
  const { setOpenMobile } = useSidebar()

  return GROUPS.map((group, index) => (
    <SidebarGroup key={group} className="p-0">
      {index > 0 && (
        <SidebarGroupLabel className="text-muted-foreground h-auto px-2.5 pb-1.5 text-meta leading-normal">
          {group}
        </SidebarGroupLabel>
      )}
      <SidebarMenu className="gap-px">
        {NAV.filter((item) => item.group === group).map(({ title, url, icon: Icon }) => (
          <SidebarMenuItem key={url}>
            <SidebarMenuButton
              asChild
              tooltip={title}
              isActive={pathname.startsWith(url)}
              className="text-sidebar-foreground hover:text-foreground data-[active=true]:bg-primary/12 dark:data-[active=true]:bg-primary/12 data-[active=true]:text-foreground h-(--control-h) [&>svg]:size-4 gap-2.5 rounded-sm px-2.5 text-meta font-medium"
            >
              <Link to={url} onClick={() => setOpenMobile(false)}>
                <Icon stroke={1.75} />
                <span>{title}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  ))
}
