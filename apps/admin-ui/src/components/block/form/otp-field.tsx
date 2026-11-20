import { useFieldErrors } from '@montara-pass/shared/react/form'
import { useFieldContext } from '@montara-pass/shared/react/form-context'
import { REGEXP_ONLY_DIGITS } from 'input-otp'
import { useId } from 'react'

import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from '@/components/ui/input-otp'

interface OtpFieldProps {
  label: string
  /** What the server refused marks the field as well. */
  invalid?: boolean
  /** A refusal from the server, said under the field and tied to it. */
  errorMessage?: string
  autoFocus?: boolean
}

/** A 6-digit code from an authenticator app: three boxes, a dash, three more. */
export default function OtpField({
  label,
  invalid = false,
  errorMessage,
  autoFocus,
}: OtpFieldProps) {
  const field = useFieldContext<string>()
  const errors = useFieldErrors()
  const error = errors[0]?.message ?? errorMessage
  const inputId = `${useId()}-${field.name}`
  const errorId = `${inputId}-error`

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-muted-foreground px-0.5 text-xs">
        {label}
      </label>
      <InputOTP
        id={inputId}
        name={field.name}
        maxLength={6}
        pattern={REGEXP_ONLY_DIGITS}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus={autoFocus}
        value={field.state.value}
        onChange={field.handleChange}
        onBlur={field.handleBlur}
        aria-invalid={error || invalid ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      >
        <InputOTPGroup>
          <InputOTPSlot index={0} />
          <InputOTPSlot index={1} />
          <InputOTPSlot index={2} />
        </InputOTPGroup>
        <InputOTPSeparator />
        <InputOTPGroup>
          <InputOTPSlot index={3} />
          <InputOTPSlot index={4} />
          <InputOTPSlot index={5} />
        </InputOTPGroup>
      </InputOTP>
      {error && (
        <p id={errorId} role="alert" className="text-danger px-0.5 text-meta">
          {error}
        </p>
      )}
    </div>
  )
}
