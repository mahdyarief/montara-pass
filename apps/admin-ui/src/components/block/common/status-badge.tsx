import { cn } from '@montara-pass/shared/cn'

/** A tone's tint and ink, for anything drawn in it. */
export const TONES = {
  good: 'bg-good-bg text-good',
  warn: 'bg-warn-bg text-warn',
  info: 'bg-info-bg text-info',
  neutral: 'bg-neutral-bg text-muted-foreground',
} as const

export type BadgeTone = keyof typeof TONES

interface StatusBadgeProps {
  tone: BadgeTone
  children: React.ReactNode
  /** sm sits in a card's corner; md in a table cell. */
  size?: 'sm' | 'md'
  /** A dot before the word, for a state that is live. */
  dot?: boolean
  className?: string
}

/** A status in monospace capitals on its tone's tint. The word carries it, not the color. */
export default function StatusBadge({
  tone,
  children,
  size = 'md',
  dot,
  className,
}: StatusBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-[5px] rounded-sm py-[3px] font-mono font-medium tracking-[0.6px] whitespace-nowrap uppercase',
        size === 'sm' ? 'px-[7px] text-micro' : 'px-2 text-micro',
        TONES[tone],
        className
      )}
    >
      {dot && <span aria-hidden className="size-1 rounded-full bg-current" />}
      {children}
    </span>
  )
}
