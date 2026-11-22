import { cn } from '@montara-pass/shared/cn'

import StatusBadge, { type BadgeTone } from '@/components/block/common/status-badge'
import { Button } from '@/components/ui/button'

interface SecuritySectionProps {
  id: string
  title: string
  description?: string
  /** At the far end of the heading: the section's one action, or a count. */
  action?: React.ReactNode
  /** False for a part that brings its own outline, such as a table. */
  framed?: boolean
  className?: string
  children: React.ReactNode
}

/** One part of the security page: its heading, then what it holds in an outline. */
export default function SecuritySection({
  id,
  title,
  description,
  action,
  framed = true,
  className,
  children,
}: SecuritySectionProps) {
  return (
    <section
      aria-labelledby={id}
      className={cn('flex min-w-0 flex-col', framed ? 'gap-2.5' : 'gap-2', className)}
    >
      {/* The action drops under the heading where the two do not fit side by side. */}
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 px-1">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
          <h2 id={id} className="text-body-lg leading-[1.45] font-semibold">
            {title}
          </h2>
          {description && (
            <p className="text-muted-foreground text-meta max-w-[72ch] leading-[1.45] text-pretty">
              {description}
            </p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {framed ? (
        <div className="rounded-card flex flex-col overflow-hidden border">{children}</div>
      ) : (
        children
      )}
    </section>
  )
}

/** A card's first line: its state as a badge, then a sentence on what that means. */
export function StateRow({
  tone,
  state,
  children,
}: {
  tone: BadgeTone
  state: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-3 px-5 py-[13px]">
      <StatusBadge tone={tone} dot>
        {state}
      </StatusBadge>
      <p className="text-muted-foreground text-meta max-w-[72ch] leading-[1.4] text-pretty">
        {children}
      </p>
    </div>
  )
}

/** A section's main action: the primary blue, 30px high. */
export function PrimaryAction(props: React.ComponentProps<typeof Button>) {
  return (
    <Button
      size="xs"
      {...props}
      className={cn(
        'h-(--control-h) gap-1.5 rounded-md px-3 text-meta font-medium [&_svg]:size-3.5',
        props.className
      )}
    />
  )
}

/** A quieter action on a card's tint, 30px high; `small` is the 26px one in a table row. */
export function QuietAction({
  small,
  className,
  ...props
}: React.ComponentProps<typeof Button> & { small?: boolean }) {
  return (
    <Button
      variant="outline"
      size="xs"
      {...props}
      className={cn(
        'bg-card hover:bg-hover rounded-md font-medium',
        small
          ? 'h-(--control-h-sm) gap-1 rounded-sm px-2 text-label [&_svg]:size-3'
          : 'h-(--control-h) gap-1.5 px-3 text-meta [&_svg]:size-3.5',
        className
      )}
    />
  )
}

/** A square tile holding a row's icon; `inTable` is the 30px one on the page's darkest tone. */
export function IconTile({
  children,
  size = 28,
  inTable,
}: {
  children: React.ReactNode
  size?: 28 | 30
  inTable?: boolean
}) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-md border',
        inTable ? 'bg-background size-[30px]' : 'bg-card',
        !inTable && (size === 30 ? 'size-[30px]' : 'size-7')
      )}
    >
      {children}
    </span>
  )
}
