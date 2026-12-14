import { cn } from '@montara-pass/shared/cn'
import { useLayoutEffect, useRef } from 'react'

import { formatPriceInput } from './plan-price-drafts'

interface PriceAmountInputProps {
  id: string
  currency: 'IDR' | 'USD'
  value: string
  onChange: (formatted: string) => void
  placeholder?: string
  'aria-invalid'?: boolean
  className?: string
}

function isMeaningfulChar(char: string, isIdr: boolean): boolean {
  if (char >= '0' && char <= '9') return true
  return !isIdr && char === '.'
}

function countMeaningfulBefore(text: string, index: number, isIdr: boolean): number {
  let count = 0
  for (let i = 0; i < Math.min(index, text.length); i++) {
    if (isMeaningfulChar(text[i], isIdr)) count++
  }
  return count
}

function indexForMeaningfulCount(formatted: string, targetCount: number, isIdr: boolean): number {
  if (targetCount <= 0) return 0
  let seen = 0
  for (let i = 0; i < formatted.length; i++) {
    if (isMeaningfulChar(formatted[i], isIdr)) {
      seen++
      if (seen === targetCount) return i + 1
    }
  }
  return formatted.length
}

export function PriceAmountInput({
  id,
  currency,
  value,
  onChange,
  placeholder,
  'aria-invalid': ariaInvalid,
  className,
}: PriceAmountInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const pendingCaretRef = useRef<number | null>(null)
  const isIdr = currency === 'IDR'
  const thousandSep = isIdr ? '.' : ','

  useLayoutEffect(() => {
    const caret = pendingCaretRef.current
    if (caret === null) return
    pendingCaretRef.current = null
    const el = inputRef.current
    if (el && document.activeElement === el) {
      el.setSelectionRange(caret, caret)
    }
  }, [value])

  const commitFormatted = (raw: string, rawCaret: number) => {
    const meaningfulBefore = countMeaningfulBefore(raw, rawCaret, isIdr)
    const formatted = formatPriceInput(raw, currency)
    pendingCaretRef.current = indexForMeaningfulCount(formatted, meaningfulBefore, isIdr)
    onChange(formatted)
  }

  return (
    <input
      ref={inputRef}
      id={id}
      type="text"
      inputMode={isIdr ? 'numeric' : 'decimal'}
      autoComplete="off"
      value={value}
      aria-invalid={ariaInvalid}
      placeholder={placeholder ?? (isIdr ? '250.000' : '25')}
      onKeyDown={(e) => {
        const el = e.currentTarget
        const start = el.selectionStart
        const end = el.selectionEnd
        if (start === null || end === null || start !== end) return

        if (e.key === 'Backspace' && start > 1 && value[start - 1] === thousandSep) {
          e.preventDefault()
          const nextRaw = value.slice(0, start - 2) + value.slice(start)
          commitFormatted(nextRaw, start - 2)
        } else if (e.key === 'Delete' && start + 1 < value.length && value[start] === thousandSep) {
          e.preventDefault()
          const nextRaw = value.slice(0, start) + value.slice(start + 2)
          commitFormatted(nextRaw, start)
        }
      }}
      onChange={(e) => {
        const raw = e.target.value
        const rawCaret = e.target.selectionStart ?? raw.length
        commitFormatted(raw, rawCaret)
      }}
      className={cn(
        'field-box bg-field text-body placeholder:text-muted-foreground w-full rounded-control font-mono tabular-nums outline-none',
        className
      )}
    />
  )
}
