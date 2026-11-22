import { cn } from '@montara-pass/shared/cn'

interface EmptyStateProps {
  title: string
  /** What will be here, or how to put the first one here. */
  description?: string
  /** The page's own line icon, in a tile: the one picture an empty page has. */
  icon?: React.ComponentType<{ className?: string }>
  /** Said about a failure rather than an absence: announced, in the danger color. */
  error?: boolean
  className?: string
}

/**
 * Nothing to list: said where the list would be, in the list's own shape.
 * The way to add the first one is the page's own button, not a second one
 * here.
 */
export default function EmptyState({
  title,
  description,
  icon: Icon,
  error = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      role={error ? 'alert' : undefined}
      className={cn(
        'fade-in rounded-card flex min-h-[320px] flex-col items-center justify-center gap-4 border px-6 py-14 text-center',
        className
      )}
    >
      {Icon && (
        <span className="rounded-card bg-background text-muted-foreground inline-flex size-12 items-center justify-center border">
          <Icon className="size-5" />
        </span>
      )}
      <div className="flex max-w-[44ch] flex-col gap-1">
        <p className="text-body-lg font-semibold text-balance">{title}</p>
        {description && (
          <p
            className={cn(
              'text-meta text-balance whitespace-pre-line',
              error ? 'text-danger' : 'text-muted-foreground'
            )}
          >
            {description}
          </p>
        )}
      </div>
    </div>
  )
}
