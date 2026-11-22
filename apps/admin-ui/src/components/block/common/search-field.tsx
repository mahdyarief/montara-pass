import { IconSearch, IconX } from '@tabler/icons-react'
import { useEffect, useRef } from 'react'

/** The search box, focused from anywhere on the page with ⌘K or Ctrl+K. */
export default function SearchField({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  /** The field's name for a screen reader: 'Search by plan or code'. */
  label: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        ref.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    // Focus is drawn on the box, and a click anywhere in it (the icon, the
    // padding beside the input) puts the caret in.
    <div
      className="field-box bg-background flex h-(--control-h) w-(--search-w) max-w-full items-center gap-2 rounded-md pr-1 pl-2.5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault()
          ref.current?.focus()
        }
      }}
    >
      <IconSearch aria-hidden className="text-muted-foreground size-[13px] shrink-0" />
      <input
        ref={ref}
        type="search"
        aria-label={label}
        aria-keyshortcuts="Meta+K Control+K"
        placeholder={placeholder}
        className="text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-meta outline-none [&::-webkit-search-cancel-button]:appearance-none"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && value) {
            // Escape empties the search rather than leaving it to the pointer.
            event.preventDefault()
            onChange('')
          }
        }}
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange('')
            ref.current?.focus()
          }}
          className="text-muted-foreground hover:bg-hover hover:text-foreground flex size-(--icon-btn-sm) shrink-0 items-center justify-center rounded-sm transition-colors duration-[120ms] motion-reduce:transition-none"
        >
          <IconX aria-hidden className="size-3.5" />
        </button>
      ) : (
        <kbd
          aria-hidden
          className="text-muted-foreground mr-1 hidden shrink-0 rounded-[4px] font-mono text-micro tracking-[0.2px] @min-[560px]:block"
        >
          ⌘K
        </kbd>
      )}
    </div>
  )
}
