import {
  SignInSchema,
  TotpCodeSchema,
  TotpDisableSchema,
} from '@montara-pass/shared/api/dtos/auth/schema'
import { hasAccountPassword, REAUTH_NOTE } from '@montara-pass/shared/auth/reauth'
import { totpSecret } from '@montara-pass/shared/auth/totp'
import { totpQrCode } from '@montara-pass/shared/auth/totp-qr'
import { checked } from '@montara-pass/shared/react/form'
import { IconShieldCheck, IconShieldOff } from '@tabler/icons-react'
import { useStore } from '@tanstack/react-form'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import z from 'zod'

import type { Models } from '@/lib/api/models'

import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { useAppForm } from '@/hooks/form'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'
import { PROFILE_QUERY_KEY } from '@/lib/api/queries/auth'
import { services } from '@/lib/api/services'
import { confirmTotp } from '@/lib/auth/email-auth'

import SecuritySection, { PrimaryAction, QuietAction, StateRow } from './section'

// Turning it on takes the password alone; the code field is not shown.
const EnableSchema = SignInSchema.pick({ password: true }).extend({ code: z.string() })
// An account without a password gives none: a recent sign-in stands for it.
const NO_PASSWORD = { password: z.string() }

/**
 * TOTP: signing in also asks for a code from an authenticator app. Turning it
 * on asks for the account password, shows the secret and the backup codes
 * once, and takes effect when a code from it has been verified.
 */
export default function TwoFactor() {
  const queryClient = useQueryClient()
  const { data } = useQuery(queries.auth.profile())
  const enabled = data?.totp_enabled
  const hasPassword = hasAccountPassword(data)
  // The password step: the way in to turning it on, or off.
  const [asking, setAsking] = useState(false)
  // The secret being set up, until a code from it is verified.
  const [setup, setSetup] = useState<Models.TotpSetup | null>(null)
  // What the server refused, as opposed to what the fields say about themselves.
  const [refused, setRefused] = useState('')
  const busy = asking || setup !== null

  const refresh = () => queryClient.invalidateQueries({ queryKey: [PROFILE_QUERY_KEY] })

  const passwordForm = useAppForm({
    defaultValues: { password: '', code: '' },
    validationLogic: checked,
    validators: {
      onDynamic: (enabled ? TotpDisableSchema : EnableSchema).extend(
        hasPassword ? {} : NO_PASSWORD
      ),
    },
    onSubmit: async ({ value }) => {
      setRefused('')
      try {
        if (enabled) {
          await services.auth.totpDisable(
            value.password,
            value.code.replace(/\s/g, '').toLowerCase()
          )
          toast.success('Two-step verification is off')
          await refresh()
          setAsking(false)
        } else {
          // The secret replaces this dialog with the one that shows it.
          setSetup((await services.auth.totpEnable(value.password)).data)
          setAsking(false)
        }
        passwordForm.reset()
      } catch (error) {
        setRefused(axiosErrorMessage(error))
      }
    },
  })

  const codeForm = useAppForm({
    defaultValues: { code: '' },
    validationLogic: checked,
    validators: { onDynamic: TotpCodeSchema },
    onSubmit: async ({ value }) => {
      if (!setup) return
      setRefused('')
      try {
        await confirmTotp(setup.totp_token, value.code.replace(/\s/g, ''))
        toast.success('Two-step verification is on')
        setSetup(null)
        codeForm.reset()
        await refresh()
      } catch (error) {
        setRefused(error instanceof Error ? error.message : 'Verification failed. Try again.')
      }
    },
  })

  const passwordSubmitting = useStore(passwordForm.store, (s) => s.isSubmitting)
  const codeSubmitting = useStore(codeForm.store, (s) => s.isSubmitting)

  return (
    <SecuritySection
      id="totp"
      title="Two-step verification (TOTP)"
      description="A code from an authenticator app is asked for on every sign-in."
      action={
        enabled ? (
          <QuietAction disabled={busy} onClick={() => setAsking(true)}>
            <IconShieldOff />
            Turn off
          </QuietAction>
        ) : (
          <PrimaryAction disabled={enabled === undefined || busy} onClick={() => setAsking(true)}>
            <IconShieldCheck />
            Turn on
          </PrimaryAction>
        )
      }
    >
      {enabled ? (
        <StateRow tone="good" state="On">
          Enabled. Sign-in asks for a code from your authenticator app.
        </StateRow>
      ) : (
        <StateRow tone="neutral" state="Off">
          Not enabled. Sign-in asks for the account password only.
        </StateRow>
      )}

      <SimpleAlertScrollableDialogForm
        open={asking}
        onOpenChange={(open) => {
          if (!open) {
            setRefused('')
            passwordForm.reset()
          }
          setAsking(open)
        }}
        title={enabled ? 'Turn off two-step verification' : 'Turn on two-step verification'}
        description={
          enabled
            ? 'Sign-in goes back to asking for the account password alone. Existing backup codes stop working.'
            : 'First the account password, then a code from your authenticator app.'
        }
        onSubmit={(e) => {
          e.preventDefault()
          void passwordForm.handleSubmit()
        }}
        cancelText="Cancel"
        confirmText={enabled ? 'Turn off' : 'Continue'}
        busyText={enabled ? 'Turning off…' : 'Checking…'}
        loading={passwordSubmitting}
        size="sm"
      >
        {hasPassword ? (
          <passwordForm.AppField
            name="password"
            children={(field) => (
              <field.AuthField
                label="Account password"
                type="password"
                autoComplete="current-password"
                autoFocus
                errorMessage={refused}
              />
            )}
          />
        ) : (
          <p className="text-muted-foreground text-meta">{REAUTH_NOTE}</p>
        )}
        {enabled && (
          <passwordForm.AppField
            name="code"
            children={(field) => (
              <field.AuthField
                label="Code from your authenticator app, or a backup code"
                autoComplete="one-time-code"
                spellCheck={false}
                autoFocus={!hasPassword}
                errorMessage={refused}
              />
            )}
          />
        )}
        {!hasPassword && !enabled && refused && (
          <p role="alert" className="text-danger text-meta whitespace-pre-line">
            {refused}
          </p>
        )}
      </SimpleAlertScrollableDialogForm>

      <SimpleAlertScrollableDialogForm
        open={setup !== null}
        onOpenChange={(open) => {
          if (open) return
          setSetup(null)
          setRefused('')
          codeForm.reset()
        }}
        title="Scan, then verify"
        description="The secret and the backup codes are shown once. Verify a code from the app to turn it on."
        onSubmit={(e) => {
          e.preventDefault()
          void codeForm.handleSubmit()
        }}
        cancelText="Cancel"
        confirmText="Verify and turn on"
        busyText="Verifying…"
        loading={codeSubmitting}
        size="md"
      >
        {setup && (
          <>
            <div className="flex flex-col items-start gap-4 sm:flex-row">
              {/* Dark on white whatever the theme: what scanners read best. */}
              <img
                src={totpQrCode(setup.totp_uri)}
                alt="QR code for your authenticator app"
                width={160}
                height={160}
                className="rounded-control size-40 shrink-0 bg-white p-2"
              />
              <div className="flex min-w-0 flex-col gap-1.5 text-meta">
                <p>Scan the code with your authenticator app, or enter this key:</p>
                <code className="bg-card rounded-control px-2 py-1 font-mono break-all select-all">
                  {totpSecret(setup.totp_uri)}
                </code>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 text-meta">
              <p>
                Backup codes: each signs you in once if you lose your device. Keep them somewhere
                safe; they are not shown again.
              </p>
              <ul className="bg-card rounded-control grid grid-cols-2 gap-x-4 gap-y-1 px-3 py-2 font-mono select-all">
                {setup.backup_codes.map((code) => (
                  <li key={code}>{code}</li>
                ))}
              </ul>
            </div>

            <codeForm.AppField
              name="code"
              children={(field) => (
                <field.OtpField label="6-digit code from the app" errorMessage={refused} />
              )}
            />
          </>
        )}
      </SimpleAlertScrollableDialogForm>
    </SecuritySection>
  )
}
