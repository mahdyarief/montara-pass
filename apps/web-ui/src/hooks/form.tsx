import { fieldContext, formContext } from '@montara-pass/shared/react/form-context'
import { createFormHook } from '@tanstack/react-form'

import AuthField from '@/components/block/form/auth-field'
import OtpField from '@/components/block/form/otp-field'
import PasswordField from '@/components/block/form/password-field'
import RichTextField from '@/components/block/form/rich-text-field'
import SelectField from '@/components/block/form/select-field'
import SubmitButton from '@/components/block/form/submit'
import SwitchField from '@/components/block/form/switch-field'
import TextField from '@/components/block/form/text-field'
import TextareaField from '@/components/block/form/textarea-field'

export const { useAppForm } = createFormHook({
  fieldComponents: {
    AuthField,
    OtpField,
    TextField,
    PasswordField,
    SelectField,
    TextareaField,
    RichTextField,
    SwitchField,
  },
  formComponents: {
    SubmitButton,
  },
  fieldContext,
  formContext,
})
