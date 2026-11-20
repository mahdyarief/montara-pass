import { checked } from '@montara-pass/shared/react/form'
import { submitForm } from '@montara-pass/shared/react/form'
import { IconKey } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import AuthCard from '@/components/block/auth/auth-card'
import TotpForm from '@/components/block/auth/totp-form'
import { Button } from '@/components/ui/button'
import { env } from '@/config/env'
import { useAppForm } from '@/hooks/form'
import { SignInSchema } from '@/lib/api/dtos/auth/schema'
import { queries } from '@/lib/api/queries'
import { signInWithEmail } from '@/lib/auth/email-auth'
import { redirectIfAuthenticated } from '@/lib/auth/handler'
import { startOidcSignIn } from '@/lib/auth/redirect-auth'
import { HOME_PATH } from '@/lib/constants/auth'

export const Route = createFileRoute('/sign-in/')({
  beforeLoad: redirectIfAuthenticated,
  component: RouteComponent,
})

function RouteComponent() {
  // Set when the account asks for a code from an authenticator app.
  const [totpToken, setTotpToken] = useState('')

  useEffect(() => {
    document.title = `Sign in · ${env.VITE_APP_NAME}`
  }, [])

  return totpToken ? (
    <AuthCard
      title="Two-step verification"
      note="Enter the 6-digit code from your authenticator app, or one of your backup codes."
    >
      <TotpForm totpToken={totpToken} onBack={() => setTotpToken('')} />
    </AuthCard>
  ) : (
    <AuthCard title="Sign in" note={`Sign in to ${env.VITE_APP_NAME} as a super user.`}>
      <SignInForm onTotp={setTotpToken} />
    </AuthCard>
  )
}

function SignInForm({ onTotp }: { onTotp: (totpToken: string) => void }) {
  const navigate = useNavigate()
  // What the server said, as opposed to what the fields say about themselves.
  const [error, setError] = useState('')
  const { data: options } = useQuery(queries.auth.signInOptions())
  // Shown until the server says otherwise: SSO only (OIDC_DISABLE_PASSWORD_LOGIN) hides it.
  const passwordLogin = options?.password !== false

  const form = useAppForm({
    defaultValues: { email: '', password: '' },
    validationLogic: checked,
    validators: { onDynamic: SignInSchema },
    onSubmit: async ({ value }) => {
      setError('')
      try {
        // The password goes as typed: a space is part of it.
        const { totpToken } = await signInWithEmail({ ...value, email: value.email.trim() })
        if (totpToken) return onTotp(totpToken)
        await navigate({ to: HOME_PATH, replace: true })
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Sign-in failed. Try again.')
      }
    },
  })

  return (
    <form
      className="flex flex-col gap-3.5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submitForm(e.currentTarget, form)
      }}
    >
      {passwordLogin && (
        <>
          <form.AppField
            name="email"
            children={(field) => (
              <field.AuthField label="Email" type="email" autoComplete="username" autoFocus />
            )}
          />
          <form.AppField
            name="password"
            children={(field) => (
              <field.AuthField
                label="Account password"
                type="password"
                autoComplete="current-password"
                invalid={!!error}
              />
            )}
          />

          <form.AppForm>
            <form.SubmitButton
              label="Sign in"
              busyLabel="Signing in…"
              size="lg"
              className="mt-1.5 w-full"
            />
          </form.AppForm>
        </>
      )}

      {error && (
        <p role="alert" className="text-danger px-0.5 text-meta whitespace-pre-line">
          {error}
        </p>
      )}

      <OidcButton onError={setError} />
    </form>
  )
}

/**
 * Sign in through the OIDC provider, when the server has one for the admin
 * panel (ADMIN_BASE_URL). It comes back to /auth/callback.
 */
function OidcButton({ onError }: { onError: (message: string) => void }) {
  const { data: options } = useQuery(queries.auth.signInOptions())
  const [leaving, setLeaving] = useState(false)
  if (!options?.oidc || !options.admin_oidc) return null

  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className="w-full"
      disabled={leaving}
      onClick={async () => {
        onError('')
        setLeaving(true)
        try {
          await startOidcSignIn()
        } catch (err) {
          onError(err instanceof Error ? err.message : 'Sign-in could not start.')
          setLeaving(false)
        }
      }}
    >
      <IconKey />
      {leaving ? `Opening ${options.oidc.name}…` : `Sign in with ${options.oidc.name}`}
    </Button>
  )
}
