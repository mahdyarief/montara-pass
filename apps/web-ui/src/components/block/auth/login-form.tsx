import { SignInSchema } from '@montara-pass/shared/api/dtos/auth/schema'
import { passkeyCancelled, passkeysSupported } from '@montara-pass/shared/auth/passkey'
import { COMMUNITY } from '@montara-pass/shared/constants/edition'
import { checked } from '@montara-pass/shared/react/form'
import { submitForm } from '@montara-pass/shared/react/form'
import { errorMessage } from '@montara-pass/shared/string'
import { IconBrandGoogle, IconFingerprint, IconKey } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { env } from '@/config/env'
import { useAppForm } from '@/hooks/form'
import { queries } from '@/lib/api/queries'
import { signInWithEmail } from '@/lib/auth/email-auth'
import { signInWithPasskey } from '@/lib/auth/passkey-auth'
import { startRedirectSignIn, type RedirectProvider } from '@/lib/auth/redirect-auth'
import { FORGOT_PASSWORD_PATH, HOME_PATH } from '@/lib/constants/auth'

import AuthShell, { authLink, authLinkStrong } from './auth-shell'
import TotpForm from './totp-form'

export default function LoginForm() {
  const navigate = useNavigate()
  // What the server said, as opposed to what the fields say about themselves.
  const [error, setError] = useState('')
  // Set when the account asks for a code from an authenticator app.
  const [totpToken, setTotpToken] = useState('')
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  // The provider the browser is leaving for, while it goes.
  const [leavingFor, setLeavingFor] = useState<RedirectProvider | null>(null)
  // Which redirect sign-ins the server offers; none while it is asked.
  const { data: options } = useQuery(queries.auth.signInOptions())
  // Shown until the server says otherwise: DISABLE_PASSWORD_LOGIN hides it.
  const passwordLogin = options?.password !== false
  // The providers whose buttons are on the screen, named for the note.
  const ways = [
    passkeysSupported() && 'a passkey',
    options?.google && 'Google',
    options?.oidc?.name,
  ].filter(Boolean)
  // Password login off and no method left: an empty form would say nothing.
  const noWayIn = options !== undefined && !passwordLogin && ways.length === 0

  useEffect(() => {
    document.title = `Sign in · ${env.VITE_APP_NAME}`
  }, [])

  // Google and OIDC come back to /auth/callback, signed in or at the TOTP step.
  const signInRedirect = async (provider: RedirectProvider) => {
    setError('')
    setLeavingFor(provider)
    try {
      await startRedirectSignIn(provider)
    } catch (err) {
      setError(errorMessage(err, 'Sign-in could not start'))
      setLeavingFor(null)
    }
  }

  // A passkey names the account and verifies the user: no password, no code.
  // One that unlocks the vault too skips the master password as well.
  const signInPasskey = async () => {
    setError('')
    setPasskeyBusy(true)
    try {
      await signInWithPasskey()
      await navigate({ to: HOME_PATH, replace: true })
    } catch (err) {
      if (!passkeyCancelled(err)) setError(errorMessage(err, 'Sign-in with a passkey failed'))
    } finally {
      setPasskeyBusy(false)
    }
  }

  const form = useAppForm({
    defaultValues: { email: '', password: '' },
    validationLogic: checked,
    validators: { onDynamic: SignInSchema },
    onSubmit: async ({ value }) => {
      setError('')

      try {
        // The password goes as typed: a space is part of it.
        const { totpToken } = await signInWithEmail({ ...value, email: value.email.trim() })
        if (totpToken) {
          setTotpToken(totpToken)
          return
        }
        await navigate({ to: HOME_PATH, replace: true })
      } catch (err) {
        setError(errorMessage(err, 'Sign-in failed. Try again.'))
      }
    },
  })

  if (totpToken) {
    return <TotpForm totpToken={totpToken} onBack={() => setTotpToken('')} />
  }

  return (
    <AuthShell
      title="Sign in"
      note={
        passwordLogin
          ? 'Sign in with your account password.'
          : noWayIn
            ? 'This server has no sign-in method that works in this browser.'
            : `Sign in with ${ways.join(' or ')}.`
      }
      foot={
        passwordLogin && (
          <Link to={FORGOT_PASSWORD_PATH} className={authLink}>
            Forgot your password?
          </Link>
        )
      }
    >
      {passwordLogin && (
        <form
          className="flex flex-col gap-3.5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submitForm(e.currentTarget, form)
          }}
        >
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
        </form>
      )}

      {error && (
        <p role="alert" className="text-danger px-0.5 text-[13px] whitespace-pre-line">
          {error}
        </p>
      )}

      {noWayIn && (
        <p className="text-muted-foreground text-center text-[13px]">
          Turn a provider on at the server, or turn password sign-in back on.
        </p>
      )}

      {passkeysSupported() && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full"
          disabled={passkeyBusy}
          onClick={() => void signInPasskey()}
        >
          <IconFingerprint />
          {passkeyBusy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
        </Button>
      )}

      {/* A passkey is this device; the rest are providers. */}
      {passkeysSupported() && (options?.google || options?.oidc) && (
        <div className="flex items-center gap-3" aria-hidden="true">
          <span className="bg-border h-px flex-1" />
          <span className="text-muted-foreground text-[13px]">or</span>
          <span className="bg-border h-px flex-1" />
        </div>
      )}

      {options?.google && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full"
          disabled={leavingFor !== null}
          onClick={() => void signInRedirect('google')}
        >
          <IconBrandGoogle />
          {leavingFor === 'google' ? 'Opening Google…' : 'Continue with Google'}
        </Button>
      )}

      {options?.oidc && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full"
          disabled={leavingFor !== null}
          onClick={() => void signInRedirect('oidc')}
        >
          <IconKey />
          {leavingFor === 'oidc'
            ? `Opening ${options.oidc.name}…`
            : `Continue with ${options.oidc.name}`}
        </Button>
      )}

      {!COMMUNITY && passwordLogin && (
        <p className="text-muted-foreground text-center text-[13px]">
          No account yet?{' '}
          <Link to="/sign-up" className={authLinkStrong}>
            Create one
          </Link>
        </p>
      )}
    </AuthShell>
  )
}
