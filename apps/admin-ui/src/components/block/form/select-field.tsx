import { cn } from '@montara-pass/shared/cn'
import { useFieldErrors } from '@montara-pass/shared/react/form'
import { useFieldContext } from '@montara-pass/shared/react/form-context'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export interface SelectOption {
  label: string
  value: string
}

interface SelectFieldProps {
  label: string
  options: SelectOption[]
  placeholder?: string
  disabled?: boolean
  required?: boolean
  onSelect?: (value: string) => void
  className?: string
}

/**
 * A labelled select input for TanStack Form: 40px on the field tone, the label
 * above, the error under it and tied to it.
 */
export default function SelectField({
  label,
  options,
  placeholder,
  disabled = false,
  required = false,
  onSelect,
  className,
}: SelectFieldProps) {
  const field = useFieldContext<string>()
  const errors = useFieldErrors()
  const error = errors[0]?.message
  const errorId = `${field.name}-error`

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={field.name} className="text-foreground text-label font-medium">
        {label}
        {required && (
          <span className="text-danger ml-1" aria-hidden="true">
            *
          </span>
        )}
      </label>
      <Select
        name={field.name}
        value={field.state.value}
        onValueChange={(value) => {
          field.handleChange(value)
          onSelect?.(value)
        }}
        disabled={disabled}
        indicatorPosition="right"
      >
        <SelectTrigger
          id={field.name}
          onBlur={field.handleBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn('h-10 w-full', className)}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent position="popper">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && (
        <p id={errorId} role="alert" className="text-danger text-meta">
          {error}
        </p>
      )}
    </div>
  )
}
