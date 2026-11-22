import { deviceName } from '@montara-pass/shared/activity'
import { SignInSchema } from '@montara-pass/shared/api/dtos/auth/schema'
import { hasAccountPassword, REAUTH_NOTE } from '@montara-pass/shared/auth/reauth'
import { formatDate } from '@montara-pass/shared/date'
import { checked } from '@montara-pass/shared/react/form'
import { IconKey } from '@tabler/icons-react'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import z from 'zod'

import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { Skeleton } from '@/components/ui/skeleton'
import { useAppForm } from '@/hooks/form'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'
import { PASSKEY_QUERY_KEY } from '@/lib/api/queries/security'
import { addPasskey, passkeyCancelled, passkeysSupported } from '@/lib/auth/passkey'

import ConfirmAction from './confirm-action'
import SecuritySection, { IconTile, QuietAction, StateRow } from './section'

const AddPasskeySchema = SignInSchema.pick({ password: true }).extend({
  name: z.string().trim().min(1, 'name is required').max(100),
})
// An account without a password gives none: a recent sign-in stands for it.
const AddPasskeyNoPasswordSchema = AddPasskeySchema.extend({ password: z.string() })

/** Passkeys on the account: signing in with a touch or a face instead of the password and code. */
export default function Passkeys() {
  const queryClient = useQueryClient()
  const { data: passkeys, isPending, error } = useQuery(queries.passkeys.list())
  const { data: profile } = useQuery(queries.auth.profile())
  const hasPassword = hasAccountPassword(profile)
  const remove = useMutation(queries.passkeys.remove())
  const [adding, setAdding] = useState(false)
  // What the server refused, as opposed to what the fields say about themselves.
  const [refused, setRefused] = useState('')
  const supported = passkeysSupported()

  const form = useAppForm({
    defaultValues: { name: deviceName(navigator.userAgent) || 'Passkey', password: '' },
    validationLogic: checked,
    validators: { onDynamic: hasPassword ? AddPasskeySchema : AddPasskeyNoPasswordSchema },
    onSubmit: async ({ value }) => {
      setRefused('')
      try {
        await addPasskey(value.name.trim(), value.password)
        toast.success('Passkey added')
        setAdding(false)
        form.reset()
        await queryClient.invalidateQueries({ queryKey: [PASSKEY_QUERY_KEY] })
      } catch (err) {
        // A closed prompt is a choice, not a failure: it says nothing.
        if (!passkeyCancelled(err)) setRefused(axiosErrorMessage(err))
      }
    },
  })

  const isSubmitting = useStore(form.store, (s) => s.isSubmitting)

  const onRemove = async (id: string, passkeyName: string) => {
    try {
      await remove.mutateAsync(id)
      toast.success(`Removed ${passkeyName}`)
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    }
  }

  return (
    <SecuritySection
      id="passkeys"
      title="Passkeys"
      description="A fingerprint, face or security key replaces the password and the code."
      action={
        <QuietAction disabled={!supported || adding} onClick={() => setAdding(true)}>
          <IconKey />
          Add a passkey
        </QuietAction>
      }
    >
      {isPending ? (
        <div className="flex min-h-[47px] items-center px-5">
          <Skeleton className="h-4 w-48" />
        </div>
      ) : error ? (
        <p role="alert" className="text-danger px-5 py-3.5 text-meta">
          {axiosErrorMessage(error)}
        </p>
      ) : passkeys?.length ? (
        <ul className="m-0 flex list-none flex-col divide-y p-0">
          {passkeys.map((passkey) => (
            <li key={passkey.id} className="flex items-center gap-3 px-5 py-[11px]">
              <IconTile>
                <IconKey aria-hidden className="text-muted-foreground size-[13px]" />
              </IconTile>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-body truncate font-semibold">{passkey.name}</span>
                <span className="text-muted-foreground truncate font-mono text-meta tracking-[0.2px] tabular-nums">
                  {[
                    `Added ${formatDate(passkey.created_at)}`,
                    passkey.last_used_at && `Last used ${formatDate(passkey.last_used_at)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <ConfirmAction
                trigger={
                  <QuietAction
                    aria-label={`Remove the passkey named ${passkey.name}`}
                    disabled={remove.isPending}
                  >
                    Remove
                  </QuietAction>
                }
                title={`Remove ${passkey.name}?`}
                description="It no longer signs you in here. Delete it from the authenticator too, or it stays in its list."
                confirm="Remove"
                cancel="Keep the passkey"
                onConfirm={() => onRemove(passkey.id, passkey.name)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <StateRow tone="neutral" state="None">
          {supported
            ? 'No passkey registered on this account yet.'
            : 'No passkey registered, and this browser cannot add one.'}
        </StateRow>
      )}

      <SimpleAlertScrollableDialogForm
        open={adding}
        onOpenChange={(open) => {
          if (!open) {
            setRefused('')
            form.reset()
          }
          setAdding(open)
        }}
        title="Add a passkey"
        description="The account password comes first. Then the browser asks for your fingerprint, face or security key."
        onSubmit={(e) => {
          e.preventDefault()
          void form.handleSubmit()
        }}
        cancelText="Cancel"
        confirmText="Add passkey"
        busyText="Waiting for your passkey…"
        loading={isSubmitting}
        size="sm"
      >
        <form.AppField
          name="name"
          children={(field) => (
            <field.TextField
              label="Name"
              placeholder="Work laptop"
              hint="What this passkey is called in the list, so you can tell it from another."
              autoFocus
            />
          )}
        />
        {hasPassword ? (
          <form.AppField
            name="password"
            children={(field) => (
              <field.AuthField
                label="Account password"
                type="password"
                autoComplete="current-password"
                errorMessage={refused}
              />
            )}
          />
        ) : (
          <>
            <p className="text-muted-foreground text-meta">{REAUTH_NOTE}</p>
            {refused && (
              <p role="alert" className="text-danger text-meta whitespace-pre-line">
                {refused}
              </p>
            )}
          </>
        )}
      </SimpleAlertScrollableDialogForm>
    </SecuritySection>
  )
}
