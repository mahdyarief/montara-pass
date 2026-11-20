import { createFormHook, revalidateLogic } from '@tanstack/react-form'

import AuthField from '@/components/block/form/auth-field'
import OtpField from '@/components/block/form/otp-field'
import SelectField from '@/components/block/form/select-field'
import SubmitButton from '@/components/block/form/submit'
import TextField from '@/components/block/form/text-field'

import { fieldContext, formContext } from './form-context'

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

/**
 * When a form is checked against its schema (validators.onDynamic): on
 * sending it, and from then on as its fields change. Nobody is told an email
 * is wrong while they are still typing it for the first time.
 */
export const checked = revalidateLogic()
