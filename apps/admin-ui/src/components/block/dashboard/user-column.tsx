import { cn } from '@montara-pass/shared/cn'
import { IconChevronRight, IconDots } from '@tabler/icons-react'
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
import { formatDay } from '@/lib/date'
import { shortPlanName } from '@/lib/string'

import PersonCell from '../common/person-cell'
import { columnMeta, OrderHeader } from '../common/react-table'
import StatusBadge, { type BadgeTone, TONES } from '../common/status-badge'

type ColumnType = AppColumnDef<Models.Account>

const muted = 'text-muted-foreground font-mono text-meta tracking-[0.2px] tabular-nums'

/** The customer accounts' columns: who, the plan held, when, their state and their billing. */
export function UserColumn() {
  return useMemo<ColumnType[]>(
    () => [
      {
        id: 'user',
        header: 'User',
        cell: ({ row }) => <PersonCell name={row.original.name} email={row.original.email} />,
        meta: columnMeta({ width: '@min-[880px]:w-[340px]' }),
      },
      {
        id: 'plan',
        header: 'Plan',
        cell: ({ row }) => <PlanChip plan={row.original.plan} />,
        meta: columnMeta({ width: 'w-px @min-[880px]:w-[182px]', hide: 'narrow' }),
      },
      {
        accessorKey: 'created_at',
        header: 'Joined',
        cell: ({ row }) => <span className={muted}>{formatDay(row.original.created_at)}</span>,
        meta: columnMeta({ width: 'w-[187px]', hide: 'wide' }),
      },
      {
        accessorKey: 'last_active_at',
        header: () => <OrderHeader label="Last active" order="most recent first" />,
        cell: ({ row }) => (
          <span className={muted}>
            {row.original.last_active_at ? formatDay(row.original.last_active_at) : 'Never'}
          </span>
        ),
        meta: columnMeta({ width: 'w-[187px]', hide: 'wide' }),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <StatusBadge tone={row.original.status === 'active' ? 'good' : 'info'} dot>
            {row.original.status}
          </StatusBadge>
        ),
        meta: columnMeta({ width: 'w-px @min-[880px]:w-auto' }),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => <RowActions account={row.original} />,
        meta: { headerClassName: 'w-px' },
      },
    ],
    []
  )
}

/** The plan held, tinted by how it is billed: a subscription, a lifetime purchase, or none. */
function PlanChip({ plan }: { plan: Models.Account['plan'] }) {
  const tone: BadgeTone = !plan ? 'neutral' : plan.billing === 'one_time' ? 'info' : 'good'
  return (
    <span
      title={plan?.name}
      className={cn(
        'inline-flex max-w-[190px] items-center gap-[5px] rounded-sm px-2 py-[3px] align-middle font-mono text-micro font-medium tracking-[0.6px] whitespace-nowrap',
        TONES[tone]
      )}
    >
      <span aria-hidden className="size-1 shrink-0 rounded-full bg-current" />
      <span className="truncate">{plan ? shortPlanName(plan.name) : 'Free'}</span>
    </span>
  )
}

/**
 * Manage opens the account's billing: its purchases for a lifetime plan, its
 * subscriptions otherwise. The menu holds both lists and the email.
 */
function RowActions({ account }: { account: Models.Account }) {
  const { plan, name, email } = account
  const who = name || email
  const purchases = plan?.billing === 'one_time'
  return (
    <div className="flex items-center justify-end gap-1.5">
      <Link
        to={purchases ? '/purchases' : '/subscriptions'}
        search={{ search: email }}
        aria-label={`Manage ${who}: ${purchases ? 'purchases' : 'subscriptions'}`}
        className="bg-card hover:bg-hover flex h-(--control-h-sm) w-(--control-h-sm) items-center justify-center gap-1.5 rounded-sm border px-2 text-label font-medium transition-colors duration-[120ms] motion-reduce:transition-none @min-[560px]:w-auto"
      >
        {/* Narrow tables keep the label's pixels for the name; the icon still
            says "opens elsewhere" and the aria-label still names the account. */}
        <span className="@max-[560px]:hidden">Manage</span>
        <IconChevronRight aria-hidden className="size-4 @min-[560px]:hidden" />
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More for ${who}`}
          className="text-muted-foreground hover:bg-hover hover:text-foreground data-[state=open]:bg-hover flex size-(--control-h-sm) items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none"
        >
          <IconDots aria-hidden className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link to="/subscriptions" search={{ search: email }}>
              View subscriptions
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/purchases" search={{ search: email }}>
              View purchases
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void navigator.clipboard
                .writeText(email)
                .then(() => toast.success('Email copied.'))
                .catch(() => toast.error('Could not copy the email.'))
            }
          >
            Copy email
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
