import type { ApiListResponse } from '@montara-pass/shared/types/api'

import { cn } from '@montara-pass/shared/cn'
import { capitalizeFirstLetter } from '@montara-pass/shared/string'
import { IconChevronDown, IconInfoCircle } from '@tabler/icons-react'
import { useQuery, type UseQueryOptions } from '@tanstack/react-query'
import { parseAsStringLiteral, useQueryState } from 'nuqs'
import { Select as SelectPrimitive } from 'radix-ui'
import { useMemo } from 'react'

import type { BillingListParams } from '@/lib/api/services/types/billing'
import type { AppColumnDef } from '@/types/column'

import EmptyState from '@/components/block/common/empty-state'
import { usePageClamp } from '@/components/block/common/page-pagination'
import ReactTable from '@/components/block/common/react-table'
import SearchField from '@/components/block/common/search-field'
import SectionCard from '@/components/block/common/section-card'
import SelectField from '@/components/block/common/select-field'
import { RowsSkeleton } from '@/components/layout/page'
import { Select, SelectContent, SelectItem } from '@/components/ui/select'
import { useDebounce } from '@/hooks/use-debounce'
import { usePaginationQuery } from '@/hooks/use-pagination-query'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { STORE_MODES } from '@/lib/api/models/billing'

/** The store's mode in the URL, live unless ?mode=test: test rows are never mixed with live ones. */
export const useStoreMode = () =>
  useQueryState('mode', parseAsStringLiteral(STORE_MODES).withDefault('live'))

/**
 * Where the list comes from, and the store mode it shows: the mode picker
 * set in a pill with its source. Live reads in the good tone, test in warn.
 */
export function StoreSourceField({ onChange }: { onChange?: () => void }) {
  const [mode, setMode] = useStoreMode()
  const tone = mode === 'live' ? 'text-good' : 'text-warn'
  return (
    <div className="bg-background flex h-8 items-center gap-2 rounded-md border px-2.5">
      <span aria-hidden className={cn('size-1.5 rounded-full bg-current', tone)} />
      <span className="text-muted-foreground text-xs">Source</span>
      <span className="font-mono text-meta font-medium tracking-[0.2px]">Lemon Squeezy</span>
      <span aria-hidden className="bg-border h-3.5 w-px" />
      <Select
        value={mode}
        indicatorPosition="right"
        onValueChange={(value) => {
          void setMode(value === 'test' ? 'test' : null)
          onChange?.()
        }}
      >
        <SelectPrimitive.Trigger
          aria-label="Store mode"
          className={cn(
            'flex items-center gap-[5px] rounded-sm font-mono text-meta font-medium tracking-[0.4px]',
            tone
          )}
        >
          <SelectPrimitive.Value />
          <IconChevronDown aria-hidden className="text-muted-foreground size-3" />
        </SelectPrimitive.Trigger>
        <SelectContent>
          <SelectItem value="live">Live</SelectItem>
          <SelectItem value="test">Test</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

interface BillingTableProps<T extends { id: string }> {
  title: string
  description: string
  /** What the list holds, in the plural and lower case: "subscriptions". */
  noun: string
  /** Said where the table would be before the first row exists. */
  emptyNote: string
  icon: React.ComponentType<{ className?: string }>
  statuses: readonly string[]
  /** At the far end of the toolbar, such as Sync. */
  actions?: React.ReactNode
  /** One line under the table on where the list comes from. */
  hint: string
  query: (
    params: BillingListParams
  ) => UseQueryOptions<
    ApiListResponse<T>,
    Error,
    ApiListResponse<T>,
    (string | BillingListParams)[]
  >
  useColumns: () => AppColumnDef<T>[]
}

/**
 * A paged table of every customer's subscriptions or purchases. The page,
 * search, status and store mode live in the URL, so a filtered list can be
 * linked to.
 */
export default function BillingTable<T extends { id: string }>({
  title,
  description,
  noun,
  emptyNote,
  icon,
  statuses,
  actions,
  hint,
  query,
  useColumns,
}: BillingTableProps<T>) {
  const { offset, limit, pageIndex } = usePaginationQuery()
  const [, setPage] = useQueryState('page')
  const [search, setSearch] = useQueryState('search')
  const [status, setStatus] = useQueryState('status')
  const [mode] = useStoreMode()
  const term = useDebounce({ value: search ?? '', delay: 500 })

  const params = useMemo(
    () => ({
      offset,
      limit,
      mode,
      ...(term ? { search: term } : {}),
      ...(status ? { status } : {}),
    }),
    [offset, limit, mode, term, status]
  )
  const { data, isPending, error } = useQuery(query(params))
  usePageClamp(pageIndex, data?.metadata.total, limit)

  const rows = data?.data ?? []
  const columns = useColumns()
  const filtered = Boolean(search || status)
  const goTo = (index: number) => void setPage(index === 0 ? null : String(index))

  return (
    <SectionCard title={title} description={description}>
      {isPending ? (
        <RowsSkeleton />
      ) : error ? (
        <EmptyState
          error
          icon={icon}
          title={`Could not load ${noun}`}
          description={`${axiosErrorMessage(error)}\nReload the page to try again.`}
        />
      ) : (
        // An empty list keeps its toolbar: the search, the status and the store
        // mode are the way back to the rows.
        <ReactTable
          toolbar={
            <>
              <div role="search" className="flex flex-wrap items-center gap-2">
                <SearchField
                  label="Search by customer or plan"
                  placeholder="Search customer or plan"
                  value={search ?? ''}
                  onChange={(value) => {
                    void setSearch(value || null)
                    goTo(0)
                  }}
                />
                <SelectField
                  aria-label="Status"
                  size="sm"
                  className="bg-background w-auto gap-2 text-meta"
                  placeholder="All statuses"
                  value={status ?? 'all'}
                  options={[
                    { label: 'All statuses', value: 'all' },
                    ...statuses.map((s) => ({ label: capitalizeFirstLetter(s), value: s })),
                  ]}
                  onSelect={(value) => {
                    void setStatus(value === 'all' ? null : value)
                    goTo(0)
                  }}
                />
                <StoreSourceField onChange={() => goTo(0)} />
              </div>
              {actions}
            </>
          }
          columns={columns}
          data={rows}
          total={data?.metadata.total ?? 0}
          pageIndex={pageIndex}
          pageSize={limit}
          pagesLabel={`${capitalizeFirstLetter(noun)} pages`}
          tableLabel={capitalizeFirstLetter(noun)}
          emptyMessage={
            <EmptyState
              className="text-foreground min-h-0 border-0 py-8"
              icon={icon}
              title={
                filtered ? 'Nothing matches' : `No ${mode === 'test' ? 'test ' : ''}${noun} yet`
              }
              description={filtered ? `No ${noun} match this search and status.` : emptyNote}
            />
          }
        />
      )}

      <p className="bg-background text-muted-foreground flex items-center gap-2 self-start rounded-md border px-2.5 py-[5px] text-xs">
        <IconInfoCircle aria-hidden className="size-[13px] shrink-0" />
        {hint}
      </p>
    </SectionCard>
  )
}
