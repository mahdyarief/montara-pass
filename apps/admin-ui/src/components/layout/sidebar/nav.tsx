import {
  IconLayoutDashboard,
  IconReceipt,
  IconRepeat,
  IconShieldLock,
  IconShoppingCart,
} from '@tabler/icons-react'

/** The sidebar's groups, in order, each named above its links as in the web app. */
export const GROUPS = ['Overview', 'Billing', 'Access'] as const

/** The admin's pages, in the order the sidebar lists them. */
export const NAV = [
  { title: 'Dashboard', url: '/dashboard', icon: IconLayoutDashboard, group: 'Overview' },
  { title: 'Plans', url: '/plans', icon: IconReceipt, group: 'Billing' },
  { title: 'Subscriptions', url: '/subscriptions', icon: IconRepeat, group: 'Billing' },
  { title: 'Purchases', url: '/purchases', icon: IconShoppingCart, group: 'Billing' },
  { title: 'Security', url: '/security', icon: IconShieldLock, group: 'Access' },
] as const
