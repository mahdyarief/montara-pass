import { useFieldErrors } from '@montara-pass/shared/react/form'
import { useFieldContext } from '@montara-pass/shared/react/form-context'
import { IconArrowDown } from '@tabler/icons-react'

interface SelectOption {
  label: string
  value: string
}

interface SelectFieldProps {
  label: string
  options: SelectOption[]
}

/**
 * A labelled native select of a form: 40px on the field tone, the label above,
 * the error under it and tied to it. Native, not a popover, so the whole list
 * is on screen the moment it opens and the platform's own keyboard works.
 */
export default function SelectField({ label, options }: SelectFieldProps) {
  const field = useFieldContext<string>()
  const errors = useFieldErrors()
  const error = errors[0]?.message
  const errorId = `${field.name}-error`

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={field.name} className="text-foreground text-label font-medium">
        {label}
      </label>
      <div className="relative">
        <select
          id={field.name}
          name={field.name}
          value={field.state.value}
          onChange={(e) => field.handleChange(e.target.value)}
          onBlur={field.handleBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="field-box bg-field text-body h-10 w-full appearance-none rounded-control pr-9 pl-3 outline-none"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <IconArrowDown
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3 my-auto size-4"
        />
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-danger text-meta">
          {error}
        </p>
      )}
    </div>
  )
}
