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

/**
 * Every page's frame on the sheet, the web app's: one 1200px measure and one
 * gutter, so moving between pages keeps the content where it was.
 */
export const PAGE_CONTAINER = 'mx-auto w-full max-w-(--page-max) px-5 pt-[22px] pb-8 sm:px-7'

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
    <div id="list-top" className={cn(PAGE_CONTAINER, 'flex flex-col gap-5', className)}>
      {/* The web app's page head: a 22px name over a 13px line, ruled off
          from what the page holds. */}
      <header className="border-border/60 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b pb-[18px]">
        <div className={cn('flex min-w-0 flex-col gap-1', headingClassName)}>
          <h1 className="text-headline font-semibold tracking-[-0.01em]">{title}</h1>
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
export const caption = 'text-muted-foreground font-mono text-micro tracking-[0.08em] uppercase'
