import { IconPlus, IconTrash } from '@tabler/icons-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'

interface PlanFeaturesListProps {
  items: string[]
  onChange: (items: string[]) => void
}

export function PlanFeaturesList({ items, onChange }: PlanFeaturesListProps) {
  const [draft, setDraft] = useState('')
  const [rowIds, setRowIds] = useState<string[]>(() => items.map(() => crypto.randomUUID()))

  const addDraft = () => {
    const trimmed = draft.trim()
    if (!trimmed) return
    setRowIds((prev) => [...prev, crypto.randomUUID()])
    onChange([...items, trimmed])
    setDraft('')
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="space-y-0.5">
        <label htmlFor="plan-feature-draft" className="text-foreground text-label font-medium">
          Feature list
        </label>
        <p className="text-muted-foreground text-xs">
          Add features one by one. Press Enter or click Add to append to the list.
        </p>
      </div>

      {items.length > 0 && (
        <ul className="m-0 list-none space-y-2 p-0">
          {items.map((item, index) => (
            <li key={rowIds[index] ?? index} className="flex items-center gap-2">
              <input
                type="text"
                value={item}
                onChange={(event) => {
                  const next = [...items]
                  next[index] = event.target.value
                  onChange(next)
                }}
                aria-label={`Feature ${index + 1}`}
                placeholder="Feature description"
                className="field-box bg-field text-body placeholder:text-muted-foreground h-10 flex-1 rounded-control px-3 outline-none"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => {
                  setRowIds((prev) => prev.filter((_, idx) => idx !== index))
                  onChange(items.filter((_, idx) => idx !== index))
                }}
                aria-label={`Remove feature ${item || index + 1}`}
                className="text-muted-foreground hover:bg-hover hover:text-danger size-10 shrink-0"
              >
                <IconTrash className="size-4" stroke={1.75} aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center gap-2">
        <input
          id="plan-feature-draft"
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              addDraft()
            }
          }}
          placeholder="Example: Unlimited devices"
          className="field-box bg-field text-body placeholder:text-muted-foreground h-10 flex-1 rounded-control px-3 outline-none"
        />
        <Button
          type="button"
          variant="outline"
          onClick={addDraft}
          disabled={!draft.trim()}
          className="h-10 shrink-0 gap-1.5"
        >
          <IconPlus className="size-4" stroke={1.75} aria-hidden />
          Add
        </Button>
      </div>
    </div>
  )
}
