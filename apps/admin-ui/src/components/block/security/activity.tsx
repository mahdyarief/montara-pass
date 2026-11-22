import { IconHistory } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'

import EmptyState from '@/components/block/common/empty-state'
import { usePageClamp } from '@/components/block/common/page-pagination'
import ReactTable from '@/components/block/common/react-table'
import { RowsSkeleton } from '@/components/layout/page'
import { usePaginationQuery } from '@/hooks/use-pagination-query'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

import { ActivityColumn } from './activity-column'
import SecuritySection from './section'

/**
 * The signed-in account's audit log: its sign-ins and what it did to items,
 * newest first, with where each sign-in came from. Kept for 90 days.
 */
export default function Activity() {
  const { offset, limit, pageIndex } = usePaginationQuery()
  const { data, isPending, error } = useQuery(queries.activity.list({ offset, limit }))
  const { data: profile } = useQuery(queries.auth.profile())
  const { data: sessions } = useQuery(queries.sessions.list())
  usePageClamp(pageIndex, data?.metadata.total, limit)
  const columns = ActivityColumn({ meId: profile?.user.id ?? '', sessions })
  const rows = data?.data ?? []

  return (
    <SecuritySection
      id="activity"
      title="Audit log"
      description="Every sign-in to this account, with its device and IP. Kept for 90 days."
      framed={false}
    >
      {isPending ? (
        <RowsSkeleton rows={3} />
      ) : error ? (
        <EmptyState
          error
          icon={IconHistory}
          title="Could not load the audit log"
          description={`${axiosErrorMessage(error)}\nReload the page to try again.`}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          className="min-h-40"
          icon={IconHistory}
          title="No activity yet"
          description="Each sign-in shows up here."
        />
      ) : (
        <ReactTable
          columns={columns}
          data={rows}
          total={data?.metadata.total ?? 0}
          pageIndex={pageIndex}
          pageSize={limit}
          pagesLabel="Audit log pages"
          tableLabel="Audit log"
        />
      )}
    </SecuritySection>
  )
}
