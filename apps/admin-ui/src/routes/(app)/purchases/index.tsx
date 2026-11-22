import { createFileRoute } from '@tanstack/react-router'

import PurchaseTable from '@/components/block/purchase/table'
import { queries } from '@/lib/api/queries'

export const Route = createFileRoute('/(app)/purchases/')({
  // Started on hover of a link here, not awaited: see the dashboard. Only the
  // unfiltered first page, which is what the sidebar opens.
  loader: ({ context: { queryClient }, location }) => {
    if (Object.keys(location.search).length === 0) {
      void queryClient.prefetchQuery(queries.purchases.list({ offset: 0, limit: 10, mode: 'live' }))
    }
  },
  component: PurchaseTable,
})
