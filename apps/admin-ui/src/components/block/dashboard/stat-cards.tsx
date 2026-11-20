import { cn } from '@montara-pass/shared/cn'
import { IconReceipt, IconRepeat, IconUserPlus, IconUsers } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'

import type { Models } from '@/lib/api/models'

import EmptyState from '@/components/block/common/empty-state'
import { caption } from '@/components/layout/page'
import { Skeleton } from '@/components/ui/skeleton'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

const count = new Intl.NumberFormat('en-US')

type Stat = {
  label: string
  icon: React.ComponentType<{ className?: string }>
  value: (stats: Models.Stats) => number
  /** One muted line on what the number counts. */
  note: (stats: Models.Stats) => string
  /** The page that lists what is counted, where there is one. */
  to?: '/subscriptions' | '/plans'
  search?: { status: string }
  /** Where the cell leads, said to a screen reader after what it counts. */
  opens?: string
}

const STATS: Stat[] = [
  {
    label: 'Subscribed users',
    icon: IconRepeat,
    value: (s) => s.subscribed_users,
    note: () => 'In a paid subscription period',
    to: '/subscriptions',
    search: { status: 'active' },
    opens: 'Opens the active subscriptions.',
  },
  {
    label: 'New users',
    icon: IconUserPlus,
    value: (s) => s.new_users_30d,
    note: () => 'Accounts made in the last 30 days',
  },
  {
    label: 'Total users',
    icon: IconUsers,
    value: (s) => s.users,
    note: () => 'Every customer account',
  },
  {
    label: 'Pricing plans',
    icon: IconReceipt,
    value: (s) => s.plans,
    note: (s) => `${count.format(s.plans_on_offer)} on offer`,
    to: '/plans',
    opens: 'Opens the plans.',
  },
]

// Hairlines between the cells: one row of four on a wide sheet, two by two
// below that, one column on a phone.
const hairlines = [
  '',
  'border-t sm:border-t-0 sm:border-l',
  'border-t xl:border-t-0 xl:border-l',
  'border-t sm:border-l xl:border-t-0',
]

/** The dashboard's four counts, read in one request, on one strip. */
export default function StatCards() {
  const { data: stats, isPending, error } = useQuery(queries.stats.overview())

  if (error) {
    return (
      <EmptyState
        error
        className="min-h-24"
        title="Could not load the counts"
        description={`${axiosErrorMessage(error)}\nReload the page to try again.`}
      />
    )
  }

  return (
    <ul
      role={isPending ? 'status' : undefined}
      aria-label={isPending ? 'Loading' : undefined}
      className="rounded-card bg-card m-0 grid list-none grid-cols-1 overflow-hidden border p-0 sm:grid-cols-2 xl:grid-cols-4"
    >
      {STATS.map((stat, index) => {
        const body = (
          <>
            <span className="flex items-center justify-between gap-2">
              <span className={caption}>{stat.label}</span>
              <stat.icon aria-hidden className="text-muted-foreground size-[13px] shrink-0" />
            </span>
            {stats ? (
              <span className="fade-in font-mono text-2xl leading-[1.1] font-semibold tracking-[-0.8px] tabular-nums">
                {count.format(stat.value(stats))}
              </span>
            ) : (
              <Skeleton className="h-[26px] w-12" />
            )}
            {stats ? (
              <span className="text-muted-foreground text-xs leading-[1.3]">
                {/* No space before the period: it ends the note, then names the destination. */}
                {stat.note(stats)}
                {stat.opens && <span className="sr-only">{`. ${stat.opens}`}</span>}
              </span>
            ) : (
              <Skeleton className="h-3.5 w-40 max-w-full" />
            )}
          </>
        )
        const cell =
          'flex h-full min-h-[calc(94px*var(--type-step))] flex-col justify-center gap-[5px] px-[18px] py-3.5'

        return (
          <li key={stat.label} className={hairlines[index]}>
            {stat.to ? (
              <Link
                to={stat.to}
                search={stat.search}
                className={cn(
                  cell,
                  // The strip clips its corners, so the ring is drawn inside the cell.
                  'hover:bg-hover transition-colors duration-[120ms] motion-reduce:transition-none focus-visible:[outline-offset:-2px]'
                )}
              >
                {body}
              </Link>
            ) : (
              <div className={cell}>{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
