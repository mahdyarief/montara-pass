import { cn } from '@montara-pass/shared/cn'
import { initials } from '@montara-pass/shared/string'

// A narrow table wraps the name and email, so the whole value can be read
// without a pointer to hover for the tooltip. An email has no spaces to break
// at, so it may break anywhere; a name breaks at its words.
const wrapName = '@max-[560px]:whitespace-normal'
const wrapEmail = '@max-[560px]:whitespace-normal @max-[560px]:[overflow-wrap:anywhere]'

/**
 * A person in a table row: initials, name and email, each cut short with its
 * full value in a tooltip. Under 560px of table the initials go, and the
 * row's width is spent on the two lines that name the person.
 */
export default function PersonCell({ name, email }: { name: string; email: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="bg-background hidden size-[calc(30px*var(--type-step))] shrink-0 items-center justify-center rounded-full border text-meta font-semibold @min-[560px]:flex">
        {initials(name || email)}
      </span>
      <div className="flex min-w-0 flex-col gap-px">
        <span
          title={name}
          className={cn('truncate text-body leading-[1.35] font-semibold', wrapName)}
        >
          {name}
        </span>
        <span title={email} className={cn('text-muted-foreground truncate text-xs', wrapEmail)}>
          {email}
        </span>
      </div>
    </div>
  )
}
