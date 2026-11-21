import { IconUsers } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useQueryState } from 'nuqs'
import { useMemo } from 'react'

import EmptyState from '@/components/block/common/empty-state'
import { usePageClamp } from '@/components/block/common/page-pagination'
import ReactTable from '@/components/block/common/react-table'
import SearchField from '@/components/block/common/search-field'
import { RowsSkeleton } from '@/components/layout/page'
import { useDebounce } from '@/hooks/use-debounce'
import { usePaginationQuery } from '@/hooks/use-pagination-query'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

import { UserColumn } from './user-column'

/**
 * Every customer account, the most recently active first, 10 to a page unless
 * another size is picked. The page and the search live in the URL, so a
 * search can be linked to.
 */
export default function UserTable() {
  const { pageIndex, limit: pageSize } = usePaginationQuery()
  const [, setPage] = useQueryState('page')
  const [search, setSearch] = useQueryState('search')
  const term = useDebounce({ value: search ?? '', delay: 500 })

  const params = useMemo(
    () => ({ offset: pageIndex * pageSize, limit: pageSize, ...(term ? { search: term } : {}) }),
    [pageIndex, pageSize, term]
  )
  const { data, isPending, error } = useQuery(queries.users.list(params))
  usePageClamp(pageIndex, data?.metadata.total, pageSize)

  const rows = data?.data ?? []
  const columns = UserColumn()
  const total = data?.metadata.total ?? 0
  const goTo = (index: number) => void setPage(index === 0 ? null : String(index))

  return (
    <section aria-labelledby="users-heading" className="flex flex-col gap-1.5">
      <header className="flex flex-col gap-0.5">
        <h2 id="users-heading" className="text-body-lg font-semibold">
          Users
        </h2>
        <p className="text-muted-foreground text-meta max-w-[72ch] text-pretty">
          Every account that signed in to Montara Pass, most recently active first.
        </p>
      </header>

      {isPending ? (
        <RowsSkeleton rows={5} />
      ) : error ? (
        <EmptyState
          error
          icon={IconUsers}
          title="Could not load users"
          description={`${axiosErrorMessage(error)}\nReload the page to try again.`}
        />
      ) : total === 0 && !search && !term ? (
        <EmptyState
          className="min-h-48"
          icon={IconUsers}
          title="No users yet"
          description="An account is listed here once someone signs up."
        />
      ) : (
        <ReactTable
          toolbar={
            <div role="search">
              <SearchField
                label="Search users by name or email"
                placeholder="Search name or email"
                value={search ?? ''}
                onChange={(value) => {
                  void setSearch(value || null)
                  goTo(0)
                }}
              />
            </div>
          }
          columns={columns}
          data={rows}
          total={total}
          pageIndex={pageIndex}
          pageSize={pageSize}
          emptyMessage={`No user matches “${search}”. Check the spelling, or search by another part of the name or email.`}
          pagesLabel="Users pages"
          tableLabel="Users"
        />
      )}
    </section>
  )
}
