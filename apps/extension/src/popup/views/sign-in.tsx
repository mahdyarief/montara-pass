import type { Models } from '@montara-pass/shared/api/models'

import { SignInSchema, TotpCodeSchema } from '@montara-pass/shared/api/dtos/auth/schema'
import { passkeyCancelled, passkeysSupported } from '@montara-pass/shared/auth/passkey'
import { COMMUNITY } from '@montara-pass/shared/constants/edition'
import { checked, submitForm } from '@montara-pass/shared/react/form'
import { errorMessage } from '@montara-pass/shared/string'
import { useEffect, useEffectEvent, useRef, useState } from 'react'

import { signInWithPasskey, verifyTotpWithPasskey } from '../../lib/account-passkey'
import { saveSignIn, signIn, signInOptions, verifyTotp } from '../../lib/api'
import { serverAllowed } from '../../lib/origin'
import {
  redirectSignInSupported,
  runRedirectSignIn,
  takeRedirectResult,
  type RedirectProvider,
  type RedirectResult,
} from '../../lib/redirect-sign-in'
import { DEFAULT_SETTINGS, getSettings } from '../../lib/storage'
import { BrandMark } from '../brand-mark'
import { useAppForm } from '../form'
import { FingerprintIcon, GoogleIcon, KeyIcon } from '../icons'

interface SignInProps {
  onSignedIn: () => void
  onSettings: () => void
}

export default function SignIn({ onSignedIn, onSettings }: SignInProps) {
  // What the server said, as opposed to what the fields say about themselves.
  const [error, setError] = useState('')
  // Accounts are made in the web app, which a self-hosted server serves itself.
  const [appUrl, setAppUrl] = useState(DEFAULT_SETTINGS.appUrl)
  // Set when the account asks for a code from an authenticator app.
  const [totpToken, setTotpToken] = useState('')
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  // Which sign-ins the server offers; none while it is asked.
  const [options, setOptions] = useState<Models.SignInOptions | null>(null)
  // The provider the identity window is open for.
  const [leavingFor, setLeavingFor] = useState<RedirectProvider | null>(null)
  // Shown until the server says otherwise: DISABLE_PASSWORD_LOGIN hides it.
  const passwordLogin = options?.password !== false
  const redirects = redirectSignInSupported()
  // The methods whose buttons are on the screen, named for the note.
  const ways = [
    passkeysSupported() && 'a passkey',
    redirects && options?.google && 'Google',
    redirects && options?.oidc?.name,
  ].filter(Boolean)
  // Password login off and no method left: an empty form would say nothing.
  const noWayIn = options !== null && !passwordLogin && ways.length === 0

  // Where a Google or OIDC sign-in ended: signed in, at the TOTP step, or refused.
  const finishRedirect = async (result: RedirectResult | null) => {
    if (!result) return
    if (result.kind === 'totp') {
      setTotpToken(result.totpToken)
    } else if (result.kind === 'error') {
      setError(result.message)
    } else {
      await saveSignIn({ access_token: result.accessToken, refresh_token: result.refreshToken })
      onSignedIn()
    }
  }

  // The end of a flow begun before the popup closed, read once it opens.
  // Once: StrictMode mounts twice in development.
  const tookEarlier = useRef(false)
  const finishEarlierRedirect = useEffectEvent((result: RedirectResult | null) =>
    finishRedirect(result)
  )

  // The identity window closes the popup: the end is read when it opens
  // again (below), or here when it stayed open in a tab.
  const signInRedirect = async (provider: RedirectProvider) => {
    setError('')
    setLeavingFor(provider)
    try {
      const { apiUrl } = await getSettings()
      if (!serverAllowed(apiUrl)) {
        throw new Error(`${apiUrl} does not use https. Change the server in Server settings.`)
      }
      await runRedirectSignIn(apiUrl, provider)
      await finishRedirect(await takeRedirectResult())
    } catch (err) {
      setError(errorMessage(err, 'Sign-in could not start'))
    } finally {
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
      onSignedIn()
    } catch (err) {
      if (!passkeyCancelled(err)) setError(errorMessage(err, 'Sign-in with a passkey failed'))
    } finally {
      setPasskeyBusy(false)
    }
  }

  useEffect(() => {
    void getSettings().then((settings) => setAppUrl(settings.appUrl))
    // Without the options the password form stays, as before.
    signInOptions().then(setOptions, () => {})
    if (tookEarlier.current) return
    tookEarlier.current = true
    takeRedirectResult()
      .then(finishEarlierRedirect)
      .catch((err) => setError(errorMessage(err, 'Sign-in failed')))
    // Once, when the popup opens.
  }, [])

  const form = useAppForm({
    defaultValues: { email: '', password: '' },
    validationLogic: checked,
    validators: { onDynamic: SignInSchema },
    onSubmit: async ({ value }) => {
      setError('')

      try {
        // The password goes as typed: a space is part of it.
        const { totpToken } = await signIn(value.email.trim(), value.password)
        if (totpToken) {
          setTotpToken(totpToken)
          return
        }
        onSignedIn()
      } catch (err) {
        setError(errorMessage(err, 'Sign-in failed'))
      }
    },
  })

  if (totpToken) {
    return (
      <TotpStep totpToken={totpToken} onSignedIn={onSignedIn} onBack={() => setTotpToken('')} />
    )
  }

  return (
    <form
      className="auth"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submitForm(e.currentTarget, form)
      }}
    >
      <BrandMark />
      <h1 className="auth-title">Sign in</h1>
      <p className="muted auth-note">
        {passwordLogin
          ? 'Sign in with your account password.'
          : noWayIn
            ? 'This server has no sign-in method that works in this browser.'
            : `Sign in with ${ways.join(' or ')}.`}
      </p>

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
        </>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {passwordLogin && (
        <form.AppForm>
          <form.SubmitButton label="Sign in" busyLabel="Signing in…" className="auth-submit" />
        </form.AppForm>
      )}
      {noWayIn && (
        <p className="muted auth-note">
          Turn a provider on at the server, or turn password sign-in back on.
        </p>
      )}
      {passkeysSupported() && (
        <button
          type="button"
          className="secondary auth-submit"
          disabled={passkeyBusy}
          onClick={() => void signInPasskey()}
        >
          <FingerprintIcon />
          {passkeyBusy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
        </button>
      )}
      {passkeysSupported() && redirects && (options?.google || options?.oidc) && (
        <div className="auth-divider" aria-hidden="true">
          or
        </div>
      )}
      {redirects && options?.google && (
        <button
          type="button"
          className="secondary auth-submit"
          disabled={leavingFor !== null}
          onClick={() => void signInRedirect('google')}
        >
          <GoogleIcon />
          {leavingFor === 'google' ? 'Opening Google…' : 'Continue with Google'}
        </button>
      )}
      {redirects && options?.oidc && (
        <button
          type="button"
          className="secondary auth-submit"
          disabled={leavingFor !== null}
          onClick={() => void signInRedirect('oidc')}
        >
          <KeyIcon />
          {leavingFor === 'oidc'
            ? `Opening ${options.oidc.name}…`
            : `Continue with ${options.oidc.name}`}
        </button>
      )}
      {!COMMUNITY && passwordLogin && (
        <p className="muted auth-note">
          No account yet?{' '}
          <a className="auth-link" href={`${appUrl}/sign-up`} target="_blank" rel="noreferrer">
            Create one
          </a>
        </p>
      )}

      <div className="auth-foot">
        {/* The reset link in the email opens the web app, so the reset starts there too. */}
        {passwordLogin && (
          <a
            className="auth-link"
            href={`${appUrl}/forgot-password`}
            target="_blank"
            rel="noreferrer"
          >
            Forgot your password?
          </a>
        )}
        <button type="button" className="auth-link" onClick={onSettings}>
          Server settings
        </button>
      </div>
    </form>
  )
}

interface TotpStepProps {
  /** From the sign-in that stopped at this step. */
  totpToken: string
  onSignedIn: () => void
  onBack: () => void
}

/** The second step of signing in, for an account that turned TOTP on. */
function TotpStep({ totpToken, onSignedIn, onBack }: TotpStepProps) {
  const [error, setError] = useState('')
  // A backup code is longer than six digits and has letters: it gets a plain field.
  const [backup, setBackup] = useState(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)

  // A passkey verifies the user, so it stands for the code. One that seals
  // the vault key opens the vault as well.
  const verifyPasskey = async () => {
    setError('')
    setPasskeyBusy(true)
    try {
      await verifyTotpWithPasskey(totpToken)
      onSignedIn()
    } catch (err) {
      if (!passkeyCancelled(err))
        setError(errorMessage(err, 'Verification with a passkey failed. Try again.'))
    } finally {
      setPasskeyBusy(false)
    }
  }

  const form = useAppForm({
    defaultValues: { code: '' },
    validationLogic: checked,
    validators: { onDynamic: TotpCodeSchema },
    onSubmit: async ({ value }) => {
      setError('')

      try {
        await verifyTotp(totpToken, value.code.replace(/\s/g, ''))
        onSignedIn()
      } catch (err) {
        setError(errorMessage(err, 'Verification failed'))
      }
    },
  })

  return (
    <form
      className="auth"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submitForm(e.currentTarget, form)
      }}
    >
      <BrandMark />
      <h1 className="auth-title">Two-step verification</h1>
      <p className="muted auth-note">
        {backup
          ? 'Enter one of your backup codes. Each one works once.'
          : 'Enter the 6-digit code from your authenticator app.'}
      </p>

      <form.AppField
        name="code"
        children={(field) =>
          backup ? (
            <field.AuthField label="Backup code" autoComplete="off" autoFocus invalid={!!error} />
          ) : (
            <field.OtpField label="Code" autoFocus invalid={!!error} />
          )
        }
      />

      <button
        type="button"
        className="auth-link otp-switch"
        onClick={() => {
          setBackup((value) => !value)
          setError('')
          form.reset()
        }}
      >
        {backup ? 'Use a code from the app' : 'Use a backup code'}
      </button>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <form.AppForm>
        <form.SubmitButton label="Verify" busyLabel="Verifying…" className="auth-submit" />
      </form.AppForm>

      {passkeysSupported() && (
        <button
          type="button"
          className="secondary auth-submit"
          disabled={passkeyBusy}
          onClick={() => void verifyPasskey()}
        >
          <FingerprintIcon />
          {passkeyBusy ? 'Waiting for your passkey…' : 'Use a passkey instead'}
        </button>
      )}

      <div className="auth-foot">
        <button type="button" className="auth-link" onClick={onBack}>
          Back to sign in
        </button>
      </div>
    </form>
  )
}
