import { revalidateLogic, useSelector } from '@tanstack/react-form'

import { useFieldContext } from './form-context'

/**
 * When a form is checked against its schema (validators.onDynamic): on
 * sending it, and from then on as its fields change. Nobody is told an email
 * is wrong while they are still typing it for the first time.
 */
export const checked = revalidateLogic()

/**
 * Send a form, and put the focus on the first field it has something to say
 * about: an error under a field nobody is in goes unheard.
 */
export async function submitForm(
  el: HTMLFormElement,
  form: {
    handleSubmit: () => Promise<void>
    state: { fieldMeta: Record<string, { errors: unknown[] } | undefined> }
  }
): Promise<void> {
  await form.handleSubmit()

  const meta = form.state.fieldMeta
  const refused = Array.from(el.elements).find(
    (control) => meta[(control as HTMLInputElement).name]?.errors.length
  )
  if (refused instanceof HTMLElement) refused.focus()
}

/** What the field in context has to say about its value: a schema answers with issues. */
export function useFieldErrors(): { message?: string }[] {
  const field = useFieldContext<unknown>()
  return useSelector(field.store, (state) => state.meta.errors) as { message?: string }[]
}
