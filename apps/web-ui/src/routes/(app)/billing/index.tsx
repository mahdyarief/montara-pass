import { COMMUNITY } from '@montara-pass/shared/constants/edition'
import { createFileRoute, redirect } from '@tanstack/react-router'

import BillingBlock from '@/components/block/billing/billing'
import PageSkeleton from '@/components/layout/page-skeleton'
import { searchText } from '@/hooks/use-pagination-query'
import { HOME_PATH } from '@/lib/constants/auth'

export const Route = createFileRoute('/(app)/billing/')({
  beforeLoad: () => {
    if (COMMUNITY) throw redirect({ to: HOME_PATH, replace: true })
  },
  validateSearch: (
    search: Record<string, unknown>
  ): { plan?: string; interval?: string; checkout?: string } => ({
    plan: searchText(search.plan),
    interval: searchText(search.interval),
    checkout: searchText(search.checkout),
  }),
  component: BillingBlock,
  pendingComponent: PageSkeleton,
})
