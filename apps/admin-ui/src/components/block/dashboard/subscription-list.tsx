import { formatPrice } from '@montara-pass/shared/money'
import { initials } from '@montara-pass/shared/string'
import { IconChevronRight, IconRepeat } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'

import EmptyState from '@/components/block/common/empty-state'
import StatusBadge from '@/components/block/common/status-badge'
import { SUBSCRIPTION_TONE } from '@/components/block/subscription/column'
import { caption } from '@/components/layout/page'
import { Skeleton } from '@/components/ui/skeleton'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'
import { formatPeriod } from '@/lib/date'
import { shortPlanName } from '@/lib/string'

/** The newest live subscriptions the dashboard shows; the rest are a click away. */
export const DASHBOARD_SUBSCRIPTIONS = { offset: 0, limit: 6, mode: 'live' } as const

const INTERVAL = { month: 'Monthly', year: 'Yearly' } as const
/** A plan whose name already says how it bills. */
const PLAN_NAMES_INTERVAL = /\b(monthly|yearly|annual)\b/i

const count = new Intl.NumberFormat('en-US')

/** The newest live subscriptions as cards, with the way to every one of them. */
export default function SubscriptionList() {
  const { data, isPending, error } = useQuery(queries.subscriptions.list(DASHBOARD_SUBSCRIPTIONS))
  const rows = data?.data ?? []
  const total = data?.metadata.total ?? 0

  return (
    <section aria-labelledby="subscriptions-heading" className="flex @container flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <h2 id="subscriptions-heading" className="text-body-lg font-semibold">
            Subscriptions
          </h2>
          <p className="text-muted-foreground text-meta max-w-[72ch] text-pretty">
            Every customer's live subscription, newest first.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {data && (
            <span className={caption}>
              {count.format(total)} {total === 1 ? 'subscription' : 'subscriptions'}
            </span>
          )}
          <Link
            to="/subscriptions"
            className="bg-card hover:bg-hover flex h-(--control-h) items-center gap-1.5 rounded-md border px-3 text-meta font-medium transition-colors duration-[120ms] motion-reduce:transition-none"
          >
            View all
            <IconChevronRight aria-hidden className="text-muted-foreground size-3" />
          </Link>
        </div>
      </header>

      {isPending ? (
        <ul className={grid} role="status" aria-label="Loading">
          {Array.from({ length: 3 }, (_, index) => (
            <li key={index} className={card}>
              <Skeleton className="h-8 w-48" />
              <Skeleton className="mt-auto h-4 w-32" />
            </li>
          ))}
        </ul>
      ) : error ? (
        <EmptyState
          error
          icon={IconRepeat}
          title="Could not load subscriptions"
          description={`${axiosErrorMessage(error)}\nReload the page to try again.`}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          className="min-h-48"
          icon={IconRepeat}
          title="No subscriptions yet"
          description="A subscription is listed here once a customer starts one."
        />
      ) : (
        <ul className={`${grid} fade-in`}>
          {rows.map((s) => (
            <li key={s.id} className={card}>
              <div className="flex items-center gap-[11px]">
                <span className="bg-background flex size-(--control-h) shrink-0 items-center justify-center rounded-full border text-meta font-semibold">
                  {initials(s.user.name || s.user.email)}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-px">
                  <span
                    title={s.user.name}
                    className="truncate text-body leading-[1.35] font-semibold"
                  >
                    {s.user.name}
                  </span>
                  <span title={s.user.email} className="text-muted-foreground truncate text-xs">
                    {s.user.email}
                  </span>
                </div>
                <StatusBadge tone={SUBSCRIPTION_TONE[s.status]} size="sm">
                  {s.status}
                </StatusBadge>
              </div>
              <div className="mt-auto flex items-end justify-between gap-3 border-t pt-3">
                <div className="flex min-w-0 flex-col gap-0.5 font-mono">
                  <span className="truncate text-micro font-medium tracking-[0.6px] uppercase">
                    {/* "Pro Monthly · Monthly" says it twice: the interval is
                        added only where the plan's own name does not carry it. */}
                    {shortPlanName(s.plan.name)}
                    {s.plan.billing_interval &&
                      !PLAN_NAMES_INTERVAL.test(s.plan.name) &&
                      ` · ${INTERVAL[s.plan.billing_interval]}`}
                  </span>
                  <span className="text-muted-foreground text-meta tracking-[0.2px] tabular-nums">
                    {formatPeriod(s.current_period_start, s.current_period_end)}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-meta font-semibold tracking-[0.2px] tabular-nums">
                  {formatPrice(s.amount, s.currency)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Columns by the width of the sheet the cards sit in, not the window: the
// sidebar takes 240px of the sheet, and a card under 280px wraps its period.
// The section is the container (a grid cannot query itself).
const grid =
  'm-0 grid list-none grid-cols-1 gap-2.5 p-0 @min-[560px]:grid-cols-2 @min-[1000px]:grid-cols-3'
// The hairline sits one card-padding above the foot, so every card splits the
// same way however long the name above it runs. 12px is the card's own inset
// (DESIGN.md), so the divider is equidistant from the identity row and the edge.
const card =
  'rounded-card bg-card flex min-h-[calc(112px*var(--type-step))] flex-col gap-3 border p-3'
