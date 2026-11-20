import { useFieldErrors } from '@montara-pass/shared/react/form'
import { useFieldContext } from '@montara-pass/shared/react/form-context'
import { IconEye, IconEyeOff } from '@tabler/icons-react'
import { useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type AuthFieldProps = Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'onBlur'> & {
  label: string
  /** What the server or the vault refused marks the field as well. */
  invalid?: boolean
  /** A refusal from the server, said under the field and tied to it. */
  errorMessage?: string
}

/**
 * A field of the sign-in, sign-up and unlock screens, with its label inside
 * the box. A password gets a button that shows what was typed.
 */
export default function AuthField({
  label,
  type = 'text',
  invalid,
  errorMessage,
  ...props
}: AuthFieldProps) {
  const field = useFieldContext<string>()
  const errors = useFieldErrors()
  const [revealed, setRevealed] = useState(false)
  const secret = type === 'password'
  // What the field says about itself, or what the server refused: both are
  // drawn under the field and pointed at by `aria-describedby`.
  const error = errors[0]?.message ?? errorMessage
  // Two forms on one page can share a field name (the account password); the
  // id has to be the field's own, or a label points at both inputs.
  const inputId = `${useId()}-${field.name}`
  const errorId = `${inputId}-error`

  return (
    <div className="flex flex-col gap-1.5">
      <div className="field-box rounded-row bg-card flex min-h-[calc(58px*var(--type-step))] items-center gap-1 pr-2 pl-3.5">
        <div className="flex min-w-0 flex-1 flex-col">
          <label htmlFor={inputId} className="text-muted-foreground text-xs">
            {label}
          </label>
          <Input
            id={inputId}
            name={field.name}
            type={secret && revealed ? 'text' : type}
            value={field.state.value}
            onBlur={field.handleBlur}
            onChange={(e) => field.handleChange(e.target.value)}
            aria-invalid={error || invalid ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className="h-6.5 min-w-0 border-0 bg-transparent p-0 text-body-lg shadow-none focus-visible:ring-0"
            {...props}
          />
        </div>
        {secret && (
          <Button
            type="button"
            variant="ghost"
            mode="icon"
            size="icon"
            aria-label={`${revealed ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
            aria-pressed={revealed}
            onClick={() => setRevealed((value) => !value)}
          >
            {revealed ? <IconEyeOff /> : <IconEye />}
          </Button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-danger px-0.5 text-meta">
          {error}
        </p>
      )}
    </div>
  )
}
