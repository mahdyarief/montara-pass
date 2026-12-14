import { cn } from '@montara-pass/shared/cn'
import { formatPrice } from '@montara-pass/shared/money'
import { INTERVAL_LABEL, PROVIDER_LABEL } from '@montara-pass/shared/plan'
import {
  IconDots,
  IconPencil,
  IconPlus,
  IconReceipt,
  IconStar,
  IconTrash,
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import { columnMeta } from '../common/react-table'
import StatusBadge from '../common/status-badge'

export interface PlanRow extends Models.Plan {
  visiblePrices: Models.PlanPrice[]
}

type ColumnType = AppColumnDef<PlanRow>

const mono = 'font-mono tracking-[0.2px] tabular-nums'

interface PlanColumnHandlers {
  onEditPlan: (plan: Models.Plan) => void
  onDeletePlan: (plan: Models.Plan) => void
  onAddPrice: (planId: string) => void
  onEditPrice: (price: Models.PlanPrice) => void
  onDeletePrice: (plan: Models.Plan, price: Models.PlanPrice) => void
}

export function PlanColumn({
  onEditPlan,
  onDeletePlan,
  onAddPrice,
  onEditPrice,
  onDeletePrice,
}: PlanColumnHandlers) {
  return useMemo<ColumnType[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Plan',
        cell: ({ row }) => {
          const plan = row.original
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="bg-background flex size-[30px] shrink-0 items-center justify-center rounded-md border">
                <IconReceipt aria-hidden className="text-muted-foreground size-[13px]" />
              </span>
              <div className="flex min-w-0 flex-col">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    title={plan.name}
                    className="truncate text-body leading-[1.35] font-semibold @max-[560px]:whitespace-normal"
                  >
                    {plan.name}
                  </span>
                  <span className={cn(mono, 'text-muted-foreground text-micro shrink-0')}>
                    {plan.code}
                  </span>
                </div>
                {plan.description && (
                  <span
                    title={plan.description}
                    className="text-muted-foreground truncate text-xs @max-[560px]:whitespace-normal"
                  >
                    {plan.description}
                  </span>
                )}
              </div>
            </div>
          )
        },
        meta: columnMeta({ width: '@min-[880px]:w-[290px]' }),
      },
      {
        id: 'prices',
        header: 'Prices & methods',
        cell: ({ row }) => {
          const plan = row.original
          if (plan.visiblePrices.length === 0) {
            return (
              <button
                type="button"
                onClick={() => onAddPrice(plan.id)}
                className="text-primary text-meta font-medium hover:underline"
              >
                + Add price
              </button>
            )
          }
          return (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {plan.visiblePrices.map((price) => (
                <li key={price.id} className="flex flex-wrap items-center gap-1.5">
                  <span className="bg-panel text-muted-foreground rounded-sm border px-1.5 py-px font-mono text-micro font-medium uppercase">
                    {PROVIDER_LABEL[price.provider]}
                  </span>
                  <span className={cn(mono, 'text-foreground text-meta font-medium')}>
                    {formatPrice(price.amount, price.currency, { trimWholeDecimals: true })}
                  </span>
                  <span className="bg-background text-muted-foreground rounded-sm border px-1.5 py-px font-mono text-micro uppercase">
                    {INTERVAL_LABEL[price.interval]}
                  </span>
                  {price.discount_percent > 0 && (
                    <span className="bg-good-bg text-good rounded-sm px-1.5 py-px font-mono text-micro">
                      -{price.discount_percent}%
                    </span>
                  )}
                  {price.is_popular && (
                    <IconStar
                      aria-label="Popular"
                      className="text-warn size-3.5 shrink-0"
                      stroke={1.75}
                    />
                  )}
                  {!price.active && (
                    <span className="text-muted-foreground font-mono text-micro uppercase">
                      (Retired)
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Edit ${INTERVAL_LABEL[price.interval]} ${PROVIDER_LABEL[price.provider]} price for ${plan.name}`}
                    onClick={() => onEditPrice(price)}
                    className="text-muted-foreground hover:bg-hover hover:text-foreground inline-flex size-6 items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none"
                  >
                    <IconPencil className="size-3.5" stroke={1.75} aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${INTERVAL_LABEL[price.interval]} ${PROVIDER_LABEL[price.provider]} price for ${plan.name}`}
                    onClick={() => onDeletePrice(plan, price)}
                    className="text-muted-foreground hover:bg-hover hover:text-danger inline-flex size-6 items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none"
                  >
                    <IconTrash className="size-3.5" stroke={1.75} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )
        },
        meta: columnMeta({ width: '@min-[880px]:w-[380px]', hide: 'narrow' }),
      },
      {
        id: 'features',
        header: 'Features',
        cell: ({ row }) => {
          const items = row.original.features ?? []
          return (
            <span
              title={items.join(' · ')}
              className={cn(mono, 'text-muted-foreground text-meta whitespace-nowrap')}
            >
              {items.length > 0
                ? `${items.length} ${items.length === 1 ? 'feature' : 'features'}`
                : 'Default'}
            </span>
          )
        },
        meta: columnMeta({ width: 'w-[120px]', hide: 'wide' }),
      },
      {
        accessorKey: 'is_active',
        header: 'Status',
        cell: ({ row }) => (
          <StatusBadge
            tone={row.original.is_active ? 'good' : 'neutral'}
            dot={row.original.is_active}
          >
            {row.original.is_active ? 'On offer' : 'Retired'}
          </StatusBadge>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-auto' }),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const plan = row.original
          return (
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => onEditPlan(plan)}
                className="bg-card hover:bg-hover flex h-(--control-h-sm) items-center rounded-sm border px-2.5 text-label font-medium transition-colors duration-[120ms] motion-reduce:transition-none"
              >
                Edit
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={`More for ${plan.name}`}
                  className="text-muted-foreground hover:bg-hover hover:text-foreground data-[state=open]:bg-hover flex size-(--control-h-sm) items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none"
                >
                  <IconDots aria-hidden className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onAddPrice(plan.id)}>
                    <IconPlus stroke={1.75} />
                    Add price
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/subscriptions" search={{ search: plan.name }}>
                      View subscriptions
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/purchases" search={{ search: plan.name }}>
                      View purchases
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
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-danger focus:text-danger"
                    onSelect={() => onDeletePlan(plan)}
                  >
                    <IconTrash stroke={1.75} />
                    Delete plan
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )
        },
        meta: { headerClassName: 'w-px' },
      },
    ],
    [onEditPlan, onDeletePlan, onAddPrice, onEditPrice, onDeletePrice]
  )
}
