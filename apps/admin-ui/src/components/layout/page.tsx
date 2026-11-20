import { cn } from '@montara-pass/shared/cn'
import { useEffect } from 'react'

import { Skeleton } from '@/components/ui/skeleton'
import { env } from '@/config/env'

interface PageProps {
  title: string
  description?: string
  /** The page's own actions, at the far end of its heading. */
  actions?: React.ReactNode
  /** The space between the title and the description; a table page sets it wider. */
  headingClassName?: string
  children: React.ReactNode
  className?: string
}

/** A page of the sheet: its heading, then what it holds. No box around a box. */
export default function Page({
  title,
  description,
  actions,
  headingClassName,
  children,
  className,
}: PageProps) {
  // The tab says which page of the admin it is, so tabs and history can be told apart.
  useEffect(() => {
    document.title = title ? `${title} · ${env.VITE_APP_NAME}` : env.VITE_APP_NAME
  }, [title])

  return (
    <div
      id="list-top"
      className={cn(
        // The design's column: --page-max wide (1200 at HD, wider on a bigger
        // display) with 28px sides, centred in the sheet. The top inset clears
        // the bar's rule by more than the heading clears its own description,
        // so the title sits under the bar instead of against it.
        'mx-auto flex w-full max-w-(--page-max) flex-col gap-5 px-5 pt-5 pb-8 sm:px-(--page-x) sm:pt-6',
        className
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className={cn('flex min-w-0 flex-col gap-0.5', headingClassName)}>
          <h1 className="text-xl font-semibold tracking-[-0.01em]">{title}</h1>
          {description && (
            <p className="text-muted-foreground text-meta max-w-[72ch] text-pretty">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  )
}

/** Rows that stand in for a table while it is fetched. */
export function RowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div
      className="rounded-card divide-y overflow-hidden border"
      role="status"
      aria-label="Loading"
    >
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex h-[57px] items-center gap-4 px-4">
          {/* Lengths that differ, as names do. */}
          <Skeleton className="h-3.5" style={{ width: `${28 + ((index * 17) % 30)}%` }} />
          <Skeleton className="ml-auto h-3.5 w-20" />
        </div>
      ))}
    </div>
  )
}

/** A small label over a figure or a column: monospace capitals, set wide. */
export const caption =
  'text-muted-foreground font-mono text-micro font-medium tracking-[0.6px] uppercase'
