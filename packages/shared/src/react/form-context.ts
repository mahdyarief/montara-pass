import { createFormHookContexts } from '@tanstack/react-form'

// The contexts a form's fields and parts read their form from, in the web
// app, the admin panel and the extension. Each binds them to its own fields
// with createFormHook (hooks/form.tsx, popup/form/index.ts).
export const { fieldContext, useFieldContext, formContext, useFormContext } =
  createFormHookContexts()
