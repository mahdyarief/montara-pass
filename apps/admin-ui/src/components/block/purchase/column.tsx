import { cn } from '@montara-pass/shared/cn'
import { formatPrice } from '@montara-pass/shared/money'
import { useMemo } from 'react'

import type { Models } from '@/lib/api/models'
import type { AppColumnDef } from '@/types/column'

import { formatDay } from '@/lib/date'

import PersonCell from '../common/person-cell'
import { columnMeta } from '../common/react-table'
import { RowLink } from '../common/sheet-table'
import StatusBadge, { type BadgeTone } from '../common/status-badge'
import { mono, NameCell } from '../subscription/column'

type ColumnType = AppColumnDef<Models.Purchase>

const TONE: Record<Models.Purchase['status'], BadgeTone> = {
  paid: 'good',
  pending: 'info',
  refunded: 'warn',
  failed: 'neutral',
}

/** The purchases' columns: who, what, for how much, when, in what state. */
export function PurchaseColumn() {
  return useMemo<ColumnType[]>(
    () => [
      {
        id: 'customer',
        header: 'Customer',
        cell: ({ row }) => (
          <PersonCell name={row.original.user.name} email={row.original.user.email} />
        ),
        meta: columnMeta({ width: '@min-[880px]:w-[368px]' }),
      },
      {
        id: 'item',
        header: 'Item',
        cell: ({ row }) => <NameCell name={row.original.plan.name} note="One time" />,
        meta: columnMeta({ width: 'w-[266px]', hide: 'wide' }),
      },
      {
        accessorKey: 'amount',
        header: 'Amount',
        cell: ({ row }) => (
          <span className={cn(mono, 'text-meta whitespace-nowrap')}>
            {formatPrice(row.original.amount, row.original.currency)}
          </span>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-[186px]', hide: 'narrow' }),
      },
      {
        id: 'purchased',
        header: 'Purchased',
        // Paid, or for one not paid yet, when its checkout began.
        cell: ({ row }) => (
          <span className={cn(mono, 'text-muted-foreground text-meta whitespace-nowrap')}>
            {formatDay(row.original.paid_at ?? row.original.created_at)}
          </span>
        ),
        meta: columnMeta({ width: 'w-[236px]', hide: 'wide' }),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <StatusBadge tone={TONE[row.original.status]} dot>
            {row.original.status}
          </StatusBadge>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-auto' }),
      },
      {
        id: 'customer-purchases',
        header: () => <span className="sr-only">Customer's purchases</span>,
        cell: ({ row }) => (
          <RowLink
            to="/purchases"
            search={{ search: row.original.user.email }}
            label={`Every purchase of ${row.original.user.name || row.original.user.email}`}
          />
        ),
        meta: { headerClassName: 'w-11' },
      },
    ],
    []
  )
}
