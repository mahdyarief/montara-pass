import { isSandbox } from '@montara-pass/shared/plan'
import { IconReceipt, IconRefresh } from '@tabler/icons-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useQueryState } from 'nuqs'
import { useState } from 'react'
import { toast } from 'sonner'

import type { Models } from '@/lib/api/models'

import EmptyState from '@/components/block/common/empty-state'
import ReactTable, { PAGE_SIZES } from '@/components/block/common/react-table'
import SearchField from '@/components/block/common/search-field'
import SectionCard from '@/components/block/common/section-card'
import { RowsSkeleton } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

import { StoreSourceField, useStoreMode } from '../billing/table'
import { PlanColumn } from './column'

export default function PlanTable() {
  const { data, isPending, error } = useQuery(queries.plans.list())
  const [mode] = useStoreMode()
  const [search, setSearch] = useQueryState('search')
  const [pageIndex, setPageIndex] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0])
  // The API answers both of the store's modes at once; only one is shown.
  const inMode = (plan: Models.Plan) => isSandbox(plan) === (mode === 'test')
  const term = search?.trim().toLowerCase() ?? ''
  const plans =
    data?.filter(
      (plan) =>
        inMode(plan) &&
        (plan.name.toLowerCase().includes(term) || plan.code.toLowerCase().includes(term))
    ) ?? []
  const maxPage = Math.max(0, Math.ceil(plans.length / pageSize) - 1)
  const clampedPageIndex = Math.min(pageIndex, maxPage)
  const sync = useMutation(queries.plans.sync())
  const columns = PlanColumn()

  const onSync = async () => {
    try {
      const synced = await sync.mutateAsync()
      // The answer is every plan, retired ones included; what the catalog
      // just put on offer is the ones it marked active.
      const offered = synced.filter((plan) => plan.active && inMode(plan)).length
      const nextMax = Math.max(
        0,
        Math.ceil(
          synced.filter(
            (plan) =>
              inMode(plan) &&
              (plan.name.toLowerCase().includes(term) || plan.code.toLowerCase().includes(term))
          ).length / pageSize
        ) - 1
      )
      setPageIndex((current) => Math.min(current, nextMax))
      toast.success(
        offered === 1
          ? 'Catalog synced: 1 plan on offer.'
          : `Catalog synced: ${offered} plans on offer.`
      )
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    }
  }

  const toolbar = (
    <>
      <div role="search" className="flex flex-wrap items-center gap-2">
        <SearchField
          label="Search by plan or code"
          placeholder="Search plan or code"
          value={search ?? ''}
          onChange={(value) => {
            void setSearch(value || null)
            setPageIndex(0)
          }}
        />
        <StoreSourceField onChange={() => setPageIndex(0)} />
      </div>
      <Button
        size="xs"
        // ml-auto keeps it at the far end when the toolbar wraps it onto its own line.
        className="ml-auto h-(--control-h-sm) gap-1.5 rounded-sm px-2.5 text-label font-semibold [&_svg]:size-3.5"
        disabled={sync.isPending}
        onClick={() => void onSync()}
      >
        <IconRefresh />
        {/* The label changes while it works: nothing spins. */}
        {sync.isPending ? 'Syncing…' : 'Sync catalog'}
      </Button>
    </>
  )

  return (
    <SectionCard
      title="Plans"
      description="One plan per Lemon Squeezy variant, priced and offered exactly as the store has them."
    >
      {isPending ? (
        <RowsSkeleton rows={4} />
      ) : error ? (
        <EmptyState
          error
          icon={IconReceipt}
          title="Could not load plans"
          description={`${axiosErrorMessage(error)}\nReload the page to try again.`}
        />
      ) : (
        // The API answers every plan at once: the table sorts and pages them here.
        <ReactTable
          clientPaging
          toolbar={toolbar}
          columns={columns}
          data={plans}
          total={plans.length}
          pageIndex={clampedPageIndex}
          pageSize={pageSize}
          onPageSizeChange={(size) => {
            setPageSize(size)
            setPageIndex(0)
          }}
          columnSort={[{ id: 'amount', desc: false }]}
          // An empty catalog keeps its toolbar: the store mode picker is the way back to Live.
          emptyMessage={
            term ? (
              `No plans match “${search}”.`
            ) : (
              <EmptyState
                className="text-foreground min-h-0 border-0 py-8"
                icon={IconReceipt}
                title={mode === 'test' ? 'No test plans yet' : 'No plans yet'}
                description="A plan is what a user can buy, and each one comes from a published variant in the Lemon Squeezy store. Publish one there, then sync the catalog."
              />
            )
          }
          pagesLabel="Plans pages"
          tableLabel="Plans"
          onPageChange={setPageIndex}
        />
      )}
    </SectionCard>
  )
}
