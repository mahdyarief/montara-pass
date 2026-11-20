import { fieldContext, formContext } from '@montara-pass/shared/react/form-context'
import { createFormHook } from '@tanstack/react-form'

import AuthField from '@/components/block/form/auth-field'
import OtpField from '@/components/block/form/otp-field'
import SelectField from '@/components/block/form/select-field'
import SubmitButton from '@/components/block/form/submit'
import TextField from '@/components/block/form/text-field'

// The field set every form is composed from: sign-in's fields, and the plain
// labelled ones a dialog form uses.
export const { useAppForm } = createFormHook({
  fieldComponents: {
    AuthField,
    OtpField,
    SelectField,
    TextField,
  },
  formComponents: {
    SubmitButton,
  },
  fieldContext,
  formContext,
})
