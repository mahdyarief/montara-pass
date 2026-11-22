import { useFieldErrors } from '@montara-pass/shared/react/form'
import { useFieldContext } from '@montara-pass/shared/react/form-context'
import { REGEXP_ONLY_DIGITS } from 'input-otp'
import { useId } from 'react'

import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from '@/components/ui/input-otp'

interface OtpFieldProps {
  label: string
  /** What the server refused marks the field as well. */
  invalid?: boolean
  autoFocus?: boolean
}

/** A 6-digit code from an authenticator app: three boxes, a dash, three more. */
export default function OtpField({ label, invalid = false, autoFocus }: OtpFieldProps) {
  const field = useFieldContext<string>()
  const errors = useFieldErrors()
  const isInvalid = invalid || errors.length > 0
  // Two forms on one page can share a field name; the id is the field's own.
  const inputId = `${useId()}-${field.name}`
  const errorId = `${inputId}-error`

  return (
    <Field data-invalid={isInvalid} className="gap-1.5">
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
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
        aria-invalid={isInvalid || undefined}
        aria-describedby={errors.length > 0 ? errorId : undefined}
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
      {errors.length > 0 && <FieldError id={errorId} errors={errors} />}
    </Field>
  )
}
