import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'

import StatCards from '@/components/block/dashboard/stat-cards'
import SubscriptionList, {
  DASHBOARD_SUBSCRIPTIONS,
} from '@/components/block/dashboard/subscription-list'
import UserTable from '@/components/block/dashboard/user-table'
import Page, { caption } from '@/components/layout/page'
import { queries } from '@/lib/api/queries'
import { formatStamp } from '@/lib/date'

export const Route = createFileRoute('/(app)/dashboard/')({
  // Started on hover of a link here, not awaited: the page opens with its data
  // on the way, and its skeletons cover whatever has not arrived.
  loader: ({ context: { queryClient }, location }) => {
    void queryClient.prefetchQuery(queries.stats.overview())
    void queryClient.prefetchQuery(queries.subscriptions.list(DASHBOARD_SUBSCRIPTIONS))
    // The first page only, which is what a link here opens.
    if (Object.keys(location.search).length === 0) {
      void queryClient.prefetchQuery(queries.users.list({ offset: 0, limit: 10 }))
    }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { dataUpdatedAt } = useQuery(queries.stats.overview())

  return (
    <Page
      title="Dashboard"
      description="Counts across every customer, as of this visit."
      className="gap-(--section-gap) sm:pb-6"
      actions={
        dataUpdatedAt > 0 && (
          <div className="flex flex-col items-start gap-[3px] sm:items-end">
            <span className={caption}>Counts updated</span>
            <time
              dateTime={new Date(dataUpdatedAt).toISOString()}
              className="font-mono text-meta tracking-[0.2px] tabular-nums"
            >
              {formatStamp(dataUpdatedAt)}
            </time>
          </div>
        )
      }
    >
      <StatCards />
      <SubscriptionList />
      <UserTable />
    </Page>
  )
}
