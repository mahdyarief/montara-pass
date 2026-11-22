import { cn } from '@montara-pass/shared/cn'
import { useFieldErrors } from '@montara-pass/shared/react/form'
import { useFieldContext } from '@montara-pass/shared/react/form-context'

import { Field, FieldError, FieldLabel } from '@/components/ui/field'

type TextFieldProps = Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'onBlur'> & {
  label?: string
  onChange?: (value: string) => void
  asterisk?: boolean
}

/** A label over an input, with the field's error under it. */
export default function TextField({
  label,
  onChange,
  asterisk = false,
  className,
  ...props
}: TextFieldProps) {
  const field = useFieldContext<string | number>()
  const errors = useFieldErrors()
  const isInvalid = errors.length > 0
  const errorId = `${field.name}-error`

  return (
    <Field data-invalid={isInvalid} className="gap-1.5">
      <FieldLabel htmlFor={field.name} className="gap-1">
        {label}
        {/* Kept out of the name so the field is still called by its label. */}
        {asterisk && (
          <span className="text-danger" aria-hidden="true">
            *
          </span>
        )}
      </FieldLabel>
      <input
        id={field.name}
        name={field.name}
        value={field.state.value}
        onBlur={field.handleBlur}
        onChange={(e) => {
          field.handleChange(e.target.value)
          onChange?.(e.target.value)
        }}
        aria-invalid={isInvalid || undefined}
        aria-required={asterisk || undefined}
        aria-describedby={isInvalid ? errorId : undefined}
        {...props}
        // A caller's classes add to the field's own look, never replace it.
        className={cn(
          'field-box rounded-control bg-field placeholder:text-muted-foreground h-10 w-full min-w-0 px-3 disabled:cursor-not-allowed disabled:opacity-60',
          className
        )}
      />
      {isInvalid && <FieldError id={errorId} errors={errors} />}
    </Field>
  )
}
