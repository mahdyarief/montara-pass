import { cn } from '@montara-pass/shared/cn'
import { formatDate } from '@montara-pass/shared/date'
import { formatPrice } from '@montara-pass/shared/money'
import { isIDR, isSandbox } from '@montara-pass/shared/plan'
import {
  IconArrowDown,
  IconArrowUp,
  IconCalendar,
  IconDots,
  IconInfinity,
  IconReceipt,
} from '@tabler/icons-react'
import { Link } from '@tanstack/react-router'
import { useMemo } from 'react'
import { toast } from 'sonner'

import type { Models } from '@/lib/api/models'
import type { AppColumnDef } from '@/types/column'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import { columnMeta } from '../common/react-table'
import StatusBadge from '../common/status-badge'

type ColumnType = AppColumnDef<Models.Plan>

const INTERVAL_LABEL = { month: 'Monthly', year: 'Yearly' } as const
const mono = 'font-mono tracking-[0.2px] tabular-nums'

/** Where a plan is changed: the catalog is the Lemon Squeezy store's, the admin only reads it. */
const STORE_PRODUCTS_URL = 'https://app.lemonsqueezy.com/products'

/** Whether a time is over, read when the row renders: a discount ending mid-visit shows on the next render. */
const isPast = (iso: string) => Date.parse(iso) <= Date.now()

/** The catalog's columns: the plan, how it bills and for how much, its discount, its state and what to do with it. */
export function PlanColumn() {
  return useMemo<ColumnType[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Plan',
        cell: ({ row }) => <PlanName plan={row.original} />,
        meta: columnMeta({ width: '@min-[880px]:w-[300px]' }),
      },
      {
        accessorKey: 'code',
        header: 'Code',
        cell: ({ row }) => (
          <span className={cn(mono, 'text-muted-foreground text-meta')}>{row.original.code}</span>
        ),
        meta: columnMeta({ width: 'w-[187px]', hide: 'wide' }),
      },
      {
        id: 'billing',
        header: 'Billing',
        cell: ({ row }) => (
          <span className="bg-panel text-muted-foreground inline-block rounded-sm px-2 py-[3px] font-mono text-micro font-medium tracking-[0.2px] whitespace-nowrap">
            {row.original.billing_interval
              ? INTERVAL_LABEL[row.original.billing_interval]
              : 'One time'}
          </span>
        ),
        meta: columnMeta({ width: 'w-[142px]', hide: 'wide' }),
      },
      {
        accessorKey: 'amount',
        header: ({ column }) => {
          const sorted = column.getIsSorted()
          // The design's arrow points down for the cheapest first.
          const Arrow = sorted === 'desc' ? IconArrowUp : IconArrowDown
          return (
            <button
              type="button"
              className={cn(
                'hover:text-foreground flex items-center gap-[5px] uppercase transition-colors duration-[120ms] motion-reduce:transition-none',
                sorted && 'text-foreground'
              )}
              onClick={() => column.toggleSorting(sorted === 'asc')}
            >
              Price
              <Arrow aria-hidden className={cn('size-2.5', !sorted && 'opacity-0')} />
              <span className="sr-only">
                {sorted === 'asc'
                  ? ', cheapest first'
                  : sorted === 'desc'
                    ? ', dearest first'
                    : ', not sorted'}
              </span>
            </button>
          )
        },
        cell: ({ row }) => (
          <span className={cn(mono, 'text-meta whitespace-nowrap')}>
            <Price plan={row.original} />
          </span>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-[152px]', hide: 'narrow' }),
      },
      {
        id: 'discount',
        header: 'Discount',
        cell: ({ row }) => <Discount plan={row.original} />,
        meta: columnMeta({ width: 'w-[127px]', hide: 'wide' }),
      },
      {
        accessorKey: 'active',
        header: 'Status',
        cell: ({ row }) => (
          <StatusBadge tone={row.original.active ? 'good' : 'neutral'} dot={row.original.active}>
            {row.original.active ? 'On offer' : 'Retired'}
          </StatusBadge>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-auto' }),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => <RowActions plan={row.original} />,
        meta: { headerClassName: 'w-px' },
      },
    ],
    []
  )
}

const PLAN_ICON = { month: IconReceipt, year: IconCalendar } as const

/**
 * The plan's mark and name, cut short with its full value in a tooltip. The
 * mark says how it bills: a receipt each month, a calendar each year, and
 * infinity for one payment. The narrowest table, which has no price column,
 * says the price under the name.
 */
function PlanName({ plan }: { plan: Models.Plan }) {
  const Icon = plan.billing_interval ? PLAN_ICON[plan.billing_interval] : IconInfinity
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="bg-background flex size-[30px] shrink-0 items-center justify-center rounded-md border">
        <Icon aria-hidden className="text-muted-foreground size-[13px]" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span
          title={plan.name}
          className="truncate text-body leading-[1.35] font-semibold @max-[560px]:whitespace-normal @max-[560px]:[overflow-wrap:anywhere]"
        >
          {plan.name}
        </span>
        <span className={cn(mono, 'text-muted-foreground text-xs @min-[560px]:hidden')}>
          <Price plan={plan} />
        </span>
      </span>
    </div>
  )
}

/** The price, after what it is marked down from where there is one. */
function Price({ plan }: { plan: Models.Plan }) {
  return (
    <>
      {plan.compare_at_amount !== null && (
        <s className="text-muted-foreground mr-1.5">
          {formatPrice(plan.compare_at_amount, plan.currency)}
        </s>
      )}
      {formatPrice(plan.amount, plan.currency)}
    </>
  )
}

/**
 * The public code the checkout fills in: what it takes off, for how many
 * payments, and until when; a dash where there is none.
 */
function Discount({ plan }: { plan: Models.Plan }) {
  const { discount_amount, discount_payments, discount_ends_at, currency } = plan
  if (discount_amount === null) {
    return <span className={cn(mono, 'text-muted-foreground text-meta')}>—</span>
  }

  const ended = discount_ends_at !== null && isPast(discount_ends_at)
  const terms = [
    discount_payments !== null &&
      `${discount_payments} payment${discount_payments === 1 ? '' : 's'}`,
    discount_ends_at !== null && `${ended ? 'ended' : 'until'} ${formatDate(discount_ends_at)}`,
  ].filter(Boolean)
  return (
    <span className={cn(mono, 'flex flex-col text-xs')}>
      <span className={ended ? 'text-muted-foreground' : undefined}>
        −{formatPrice(discount_amount, currency)}
      </span>
      {terms.length > 0 && (
        <span className="text-muted-foreground font-sans text-meta">{terms.join(' · ')}</span>
      )}
    </span>
  )
}

/**
 * Edit opens the store, where the plan is changed (then synced back). The
 * menu holds who bought it and its code.
 */
function RowActions({ plan }: { plan: Models.Plan }) {
  const recurring = plan.billing === 'recurring'
  const drillSearch = { search: plan.code, ...(isSandbox(plan) ? { mode: 'test' as const } : {}) }
  return (
    <div className="flex items-center justify-end gap-1.5">
      {!isIDR(plan) && (
        <a
          href={STORE_PRODUCTS_URL}
          target="_blank"
          rel="noreferrer"
          aria-label={`Edit ${plan.name} in Lemon Squeezy (opens in a new tab)`}
          className="bg-card hover:bg-hover flex h-(--control-h-sm) items-center rounded-sm border px-2 text-label font-medium transition-colors duration-[120ms] motion-reduce:transition-none"
        >
          Edit
        </a>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More for ${plan.name}`}
          className="text-muted-foreground hover:bg-hover hover:text-foreground data-[state=open]:bg-hover flex size-(--control-h-sm) items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none"
        >
          <IconDots aria-hidden className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link to={recurring ? '/subscriptions' : '/purchases'} search={drillSearch}>
              {recurring ? 'View subscriptions' : 'View purchases'}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void navigator.clipboard
                .writeText(plan.code)
                .then(() => toast.success('Plan code copied.'))
                .catch(() => toast.error('Could not copy the plan code.'))
            }
          >
            Copy code
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
