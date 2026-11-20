import { createFileRoute } from '@tanstack/react-router'

import PlanTable from '@/components/block/plan/table'
import { queries } from '@/lib/api/queries'

export const Route = createFileRoute('/(app)/plans/')({
  // Started on hover of a link here, not awaited: see the dashboard.
  loader: ({ context: { queryClient } }) => void queryClient.prefetchQuery(queries.plans.list()),
  component: PlanTable,
})
