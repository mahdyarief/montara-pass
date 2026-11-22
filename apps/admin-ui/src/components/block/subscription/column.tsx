import { cn } from '@montara-pass/shared/cn'
import { formatPrice } from '@montara-pass/shared/money'
import { useMemo } from 'react'

import type { Models } from '@/lib/api/models'
import type { AppColumnDef } from '@/types/column'

import { formatPeriod } from '@/lib/date'

import PersonCell from '../common/person-cell'
import { columnMeta } from '../common/react-table'
import { RowLink } from '../common/sheet-table'
import StatusBadge, { type BadgeTone } from '../common/status-badge'

type ColumnType = AppColumnDef<Models.Subscription>

/** A subscription's status, in the tone it reads in wherever it is shown. */
export const SUBSCRIPTION_TONE: Record<Models.Subscription['status'], BadgeTone> = {
  active: 'good',
  pending: 'info',
  expired: 'warn',
  canceled: 'neutral',
}

const INTERVAL = { month: 'Monthly', year: 'Yearly' } as const
export const mono = 'font-mono tracking-[0.2px] tabular-nums'

/** The subscriptions' columns: who, on which plan, for how much, over which period, in what state. */
export function SubscriptionColumn() {
  return useMemo<ColumnType[]>(
    () => [
      {
        id: 'customer',
        header: 'Customer',
        cell: ({ row }) => (
          <PersonCell name={row.original.user.name} email={row.original.user.email} />
        ),
        meta: columnMeta({ width: '@min-[880px]:w-[388px]' }),
      },
      {
        id: 'plan',
        header: 'Plan',
        cell: ({ row }) => {
          const { plan } = row.original
          return (
            <NameCell
              name={plan.name}
              note={
                plan.billing_interval ? `${INTERVAL[plan.billing_interval]} billing` : 'One time'
              }
            />
          )
        },
        meta: columnMeta({ width: 'w-[246px]', hide: 'wide' }),
      },
      {
        accessorKey: 'amount',
        header: 'Price',
        cell: ({ row }) => (
          <span className={cn(mono, 'text-meta whitespace-nowrap')}>
            {formatPrice(row.original.amount, row.original.currency)}
          </span>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-[186px]', hide: 'narrow' }),
      },
      {
        id: 'period',
        header: 'Period',
        cell: ({ row }) => (
          <span className={cn(mono, 'text-muted-foreground text-meta whitespace-nowrap')}>
            {formatPeriod(row.original.current_period_start, row.original.current_period_end)}
          </span>
        ),
        meta: columnMeta({ width: 'w-[266px]', hide: 'wide' }),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <StatusBadge tone={SUBSCRIPTION_TONE[row.original.status]} dot>
            {row.original.status}
          </StatusBadge>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-auto' }),
      },
      {
        id: 'customer-subscriptions',
        header: () => <span className="sr-only">Customer's subscriptions</span>,
        cell: ({ row }) => (
          <RowLink
            to="/subscriptions"
            search={{ search: row.original.user.email }}
            label={`Every subscription of ${row.original.user.name || row.original.user.email}`}
          />
        ),
        meta: { headerClassName: 'w-11' },
      },
    ],
    []
  )
}

/** A plan's name over one muted line on how it bills. */
export function NameCell({ name, note }: { name: string; note: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-px">
      <span title={name} className="truncate text-meta leading-[1.4] font-semibold">
        {name}
      </span>
      <span className={cn(mono, 'text-muted-foreground text-label leading-[1.4]')}>{note}</span>
    </div>
  )
}
