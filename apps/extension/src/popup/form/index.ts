import { fieldContext, formContext } from '@montara-pass/shared/react/form-context'
import { createFormHook } from '@tanstack/react-form'

import {
  AuthField,
  Input,
  NotesField,
  OtpField,
  PasswordField,
  SelectField,
  SubmitButton,
  Switch,
  SwitchField,
  TextField,
} from './fields'

/**
 * The form hook of the extension, set up as TanStack Form's form composition
 * guide has it and as the web app's hooks/form.tsx does: a view names its
 * fields with form.AppField and picks a bound component for each.
 */
export const { useAppForm } = createFormHook({
  fieldComponents: {
    AuthField,
    Input,
    NotesField,
    OtpField,
    PasswordField,
    SelectField,
    Switch,
    SwitchField,
    TextField,
  },
  formComponents: {
    SubmitButton,
  },
  fieldContext,
  formContext,
})
