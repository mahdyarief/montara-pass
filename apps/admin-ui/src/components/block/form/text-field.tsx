import { cn } from '@montara-pass/shared/cn'
import { useFieldErrors } from '@montara-pass/shared/react/form'
import { useFieldContext } from '@montara-pass/shared/react/form-context'

interface TextFieldProps {
  label: string
  placeholder?: string
  /** Said under the field while it is being filled in. */
  hint?: string
  autoFocus?: boolean
  maxLength?: number
  spellCheck?: boolean
  required?: boolean
  inputClassName?: string
}

/**
 * A labelled text field of a form: 40px on the field tone, the label above,
 * the error under it and tied to it. Focus and the invalid edge are drawn on
 * the box, as DESIGN.md asks of anything typed into.
 */
export default function TextField({
  label,
  placeholder,
  hint,
  autoFocus,
  maxLength,
  spellCheck = false,
  required = false,
  inputClassName,
}: TextFieldProps) {
  const field = useFieldContext<string>()
  const errors = useFieldErrors()
  const error = errors[0]?.message
  const errorId = `${field.name}-error`
  const hintId = `${field.name}-hint`
  const describedBy =
    [error && errorId, !error && hint && hintId].filter(Boolean).join(' ') || undefined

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
      <input
        id={field.name}
        name={field.name}
        type="text"
        value={field.state.value}
        onChange={(e) => field.handleChange(e.target.value)}
        onBlur={field.handleBlur}
        placeholder={placeholder}
        autoFocus={autoFocus}
        maxLength={maxLength}
        spellCheck={spellCheck}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          'field-box bg-field text-body placeholder:text-muted-foreground h-10 w-full rounded-control px-3 outline-none',
          inputClassName
        )}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-danger text-meta">
          {error}
        </p>
      ) : (
        hint && (
          <p id={hintId} className="text-muted-foreground text-meta">
            {hint}
          </p>
        )
      )}
    </div>
  )
}
