import { INTERVAL_LABEL, PROVIDER_LABEL } from '@montara-pass/shared/plan'
import { IconPlus, IconReceipt, IconRefresh } from '@tabler/icons-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useQueryState } from 'nuqs'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import type { Models } from '@/lib/api/models'

import { ConfirmDialog } from '@/components/block/common/confirm-dialog'
import EmptyState from '@/components/block/common/empty-state'
import ReactTable, { PAGE_SIZES } from '@/components/block/common/react-table'
import SearchField from '@/components/block/common/search-field'
import SectionCard from '@/components/block/common/section-card'
import { RowsSkeleton } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

import { StoreSourceField, useStoreMode } from '../billing/table'
import { PlanColumn, type PlanRow } from './column'
import { PlanFormSheet, PlanPriceFormSheet } from './plan-form-sheet'

type DeleteTarget =
  | { kind: 'plan'; id: string; name: string }
  | { kind: 'price'; id: string; name: string }

export default function PlanTable() {
  const { data, isPending, error } = useQuery(queries.plans.list())
  const [mode] = useStoreMode()
  const isSandboxMode = mode === 'test'
  const [search, setSearch] = useQueryState('search')
  const [pageIndex, setPageIndex] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0])

  const [planFormOpen, setPlanFormOpen] = useState(false)
  const [editingPlan, setEditingPlan] = useState<Models.Plan | null>(null)

  const [priceFormOpen, setPriceFormOpen] = useState(false)
  const [editingPrice, setEditingPrice] = useState<Models.PlanPrice | null>(null)
  const [pricePlanId, setPricePlanId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)

  const sync = useMutation(queries.plans.sync())
  const deletePlan = useMutation(queries.plans.remove())
  const deletePlanPrice = useMutation(queries.planPrices.remove())

  const allPlans = useMemo(() => data ?? [], [data])
  const rows = useMemo<PlanRow[]>(() => {
    const term = search?.trim().toLowerCase() ?? ''
    return allPlans
      .filter((plan) => {
        if (!term) return true
        return (
          plan.name.toLowerCase().includes(term) ||
          plan.code.toLowerCase().includes(term) ||
          (plan.description ?? '').toLowerCase().includes(term)
        )
      })
      .map((plan) => ({
        ...plan,
        visiblePrices: (plan.prices ?? []).filter((p) => p.is_sandbox === isSandboxMode),
      }))
  }, [allPlans, isSandboxMode, search])

  const maxPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1)
  const clampedPageIndex = Math.min(pageIndex, maxPage)

  const columns = PlanColumn({
    onEditPlan: (plan) => {
      setEditingPlan(plan)
      setPlanFormOpen(true)
    },
    onDeletePlan: (plan) => {
      setDeleteTarget({ kind: 'plan', id: plan.id, name: plan.name })
    },
    onAddPrice: (planId) => {
      setEditingPrice(null)
      setPricePlanId(planId)
      setPriceFormOpen(true)
    },
    onEditPrice: (price) => {
      setEditingPrice(price)
      setPricePlanId(null)
      setPriceFormOpen(true)
    },
    onDeletePrice: (plan, price) => {
      setDeleteTarget({
        kind: 'price',
        id: price.id,
        name: `${INTERVAL_LABEL[price.interval]} ${PROVIDER_LABEL[price.provider]} price for ${plan.name}`,
      })
    },
  })

  const onSync = async () => {
    try {
      const synced = await sync.mutateAsync()
      const offered = synced.filter((plan) => plan.is_active).length
      toast.success(
        offered === 1
          ? 'Lemon Squeezy catalog synced: 1 plan on offer.'
          : `Lemon Squeezy catalog synced: ${offered} plans on offer.`
      )
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      if (deleteTarget.kind === 'plan') {
        await deletePlan.mutateAsync(deleteTarget.id)
      } else {
        await deletePlanPrice.mutateAsync(deleteTarget.id)
      }
      toast.success(`Deleted ${deleteTarget.name}.`)
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    } finally {
      setDeleteTarget(null)
    }
  }

  const term = search?.trim() ?? ''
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
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="xs"
          className="h-(--control-h-sm) gap-1.5 rounded-sm px-2.5 text-label font-medium [&_svg]:size-3.5"
          disabled={sync.isPending}
          onClick={() => void onSync()}
        >
          <IconRefresh />
          {sync.isPending ? 'Syncing…' : 'Sync Lemon Squeezy'}
        </Button>
        <Button
          variant="primary"
          size="xs"
          className="h-(--control-h-sm) gap-1.5 rounded-sm px-2.5 text-label font-semibold [&_svg]:size-3.5"
          onClick={() => {
            setEditingPlan(null)
            setPlanFormOpen(true)
          }}
        >
          <IconPlus />
          New plan
        </Button>
      </div>
    </>
  )

  return (
    <>
      <SectionCard
        title="Plans"
        description="Manage subscription tiers, feature bullets, and prices for QRIS (IDR) and Lemon Squeezy (USD)."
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
          <ReactTable
            clientPaging
            toolbar={toolbar}
            columns={columns}
            data={rows}
            total={rows.length}
            pageIndex={clampedPageIndex}
            pageSize={pageSize}
            onPageSizeChange={(size) => {
              setPageSize(size)
              setPageIndex(0)
            }}
            emptyMessage={
              term ? (
                `No plans match “${search}”.`
              ) : (
                <EmptyState
                  className="text-foreground min-h-0 border-0 py-8"
                  icon={IconReceipt}
                  title="No plans yet"
                  description="Create your first plan with New plan, or sync published variants from Lemon Squeezy."
                />
              )
            }
            pagesLabel="Plans pages"
            tableLabel="Plans"
            onPageChange={setPageIndex}
          />
        )}
      </SectionCard>

      {planFormOpen && (
        <PlanFormSheet
          onClose={() => setPlanFormOpen(false)}
          plan={editingPlan}
          isSandboxMode={isSandboxMode}
        />
      )}

      {priceFormOpen && (
        <PlanPriceFormSheet
          onClose={() => setPriceFormOpen(false)}
          plans={allPlans}
          planId={pricePlanId}
          price={editingPrice}
          isSandboxMode={isSandboxMode}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title={deleteTarget?.kind === 'plan' ? 'Delete plan' : 'Delete plan price'}
        description={
          deleteTarget?.kind === 'plan'
            ? `Plan ${deleteTarget.name} and its prices will be removed from future checkouts. Existing subscriptions stay intact.`
            : `${deleteTarget?.name ?? 'This price'} will be removed and can no longer be selected at checkout.`
        }
        loading={deletePlan.isPending || deletePlanPrice.isPending}
      />
    </>
  )
}
