import { SignInSchema } from '@montara-pass/shared/api/dtos/auth/schema'
import { checked, submitForm } from '@montara-pass/shared/react/form'
import { IconFingerprint, IconKey } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import AuthCard from '@/components/block/auth/auth-card'
import TotpForm from '@/components/block/auth/totp-form'
import { Button } from '@/components/ui/button'
import { env } from '@/config/env'
import { useAppForm } from '@/hooks/form'
import { queries } from '@/lib/api/queries'
import { signInWithEmail } from '@/lib/auth/email-auth'
import { redirectIfAuthenticated } from '@/lib/auth/handler'
import { passkeyCancelled, passkeysSupported, signInWithPasskey } from '@/lib/auth/passkey'
import { startOidcSignIn } from '@/lib/auth/redirect-auth'
import { HOME_PATH } from '@/lib/constants/auth'

export const Route = createFileRoute('/sign-in/')({
  beforeLoad: redirectIfAuthenticated,
  component: RouteComponent,
})

function RouteComponent() {
  // Set when the account asks for a code from an authenticator app.
  const [totpToken, setTotpToken] = useState('')
  const { data: options } = useQuery(queries.auth.signInOptions())
  const passwordLogin = options?.password !== false
  // The methods whose buttons are on the screen, named for the note.
  const ways = [
    passkeysSupported() && 'a passkey',
    options?.oidc && options.admin_oidc ? options.oidc.name : null,
  ].filter(Boolean)
  // Password login off and no method left: an empty form would say nothing.
  const noWayIn = options !== undefined && !passwordLogin && ways.length === 0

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
    <AuthCard
      title="Sign in"
      note={
        passwordLogin
          ? `Sign in to ${env.VITE_APP_NAME} as a super user.`
          : noWayIn
            ? 'This server has no way to sign in to the admin panel.'
            : `Sign in with ${ways.join(' or ')} as a super user.`
      }
      foot={
        passwordLogin && (
          <p className="text-muted-foreground text-center text-meta">
            Forgot the super user password?
            <br />
            Seed it again with SUPER_USER on the server.
          </p>
        )
      }
    >
      <SignInForm onTotp={setTotpToken} />
    </AuthCard>
  )
}

function SignInForm({ onTotp }: { onTotp: (totpToken: string) => void }) {
  const navigate = useNavigate()
  // What the server said, as opposed to what the fields say about themselves.
  const [error, setError] = useState('')
  const { data: options } = useQuery(queries.auth.signInOptions())
  // Shown until the server says otherwise: DISABLE_PASSWORD_LOGIN hides it.
  const passwordLogin = options?.password !== false
  // Password login off and no provider or passkey to take its place.
  const noWayIn =
    options !== undefined &&
    !passwordLogin &&
    !(options.oidc && options.admin_oidc) &&
    !passkeysSupported()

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

      {noWayIn && (
        <p className="text-muted-foreground text-center text-meta">
          Password sign-in is off, and this server offers the admin panel no other way in. Set
          oidc-issuer and admin-base-url, or turn it back on.
        </p>
      )}

      <PasskeyButton onError={setError} />

      {/* A passkey is this device; OIDC is a provider. */}
      {passkeysSupported() && options?.oidc && options.admin_oidc && (
        <div className="flex items-center gap-3" aria-hidden="true">
          <span className="bg-border h-px flex-1" />
          <span className="text-muted-foreground text-meta">or</span>
          <span className="bg-border h-px flex-1" />
        </div>
      )}

      <OidcButton onError={setError} />
    </form>
  )
}

/**
 * Sign in with one of the account's passkeys: it names the account, so
 * nothing is typed. The same one-touch way in the web app has.
 */
function PasskeyButton({ onError }: { onError: (message: string) => void }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  if (!passkeysSupported()) return null

  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className="w-full"
      disabled={busy}
      onClick={async () => {
        onError('')
        setBusy(true)
        try {
          await signInWithPasskey()
          await navigate({ to: HOME_PATH, replace: true })
        } catch (err) {
          if (!passkeyCancelled(err)) {
            onError(
              err instanceof Error ? err.message : 'Sign-in with a passkey failed. Try again.'
            )
          }
        } finally {
          setBusy(false)
        }
      }}
    >
      <IconFingerprint />
      {busy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
    </Button>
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
