import { cn } from '@montara-pass/shared/cn'
import { checked } from '@montara-pass/shared/react/form'
import { submitForm } from '@montara-pass/shared/react/form'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { env } from '@/config/env'
import { useAppForm } from '@/hooks/form'
import { SignInSchema, TotpCodeSchema } from '@/lib/api/dtos/auth/schema'
import { signInWithEmail, verifyTotp } from '@/lib/auth/email-auth'
import { redirectIfAuthenticated } from '@/lib/auth/handler'
import { HOME_PATH } from '@/lib/constants/auth'

export const Route = createFileRoute('/sign-in/')({
  beforeLoad: redirectIfAuthenticated,
  component: RouteComponent,
})

/**
 * The one generous layout of the admin: a single thing to ask, in a card in
 * the middle of the page.
 */
function RouteComponent() {
  // Set when the account asks for a code from an authenticator app.
  const [totpToken, setTotpToken] = useState('')

  useEffect(() => {
    document.title = `Sign in · ${env.VITE_APP_NAME}`
  }, [])

  return (
    <main className="bg-background flex min-h-svh items-center justify-center p-4 sm:p-6">
      <div className="rounded-sheet bg-panel flex w-full max-w-[calc(400px*var(--type-step))] flex-col gap-3.5 border px-5 pt-10 pb-8 sm:px-7 sm:pt-[calc(52px*var(--type-step))]">
        {/* Decorative: the title under it names what the screen is for. */}
        <img
          src="/static/logo-128.png"
          alt=""
          width={72}
          height={72}
          className="size-[calc(72px*var(--type-step))] self-center"
        />
        <h1 className="mt-2 mb-1.5 text-center text-display leading-tight font-bold tracking-[-0.02em] text-balance">
          {totpToken ? 'Two-step verification' : 'Sign in'}
        </h1>
        <p className="text-muted-foreground text-center text-meta text-balance">
          {totpToken
            ? 'Enter the 6-digit code from your authenticator app, or one of your backup codes.'
            : `Sign in to ${env.VITE_APP_NAME} with a super user's account password.`}
        </p>

        {totpToken ? (
          <TotpForm totpToken={totpToken} onBack={() => setTotpToken('')} />
        ) : (
          <SignInForm onTotp={setTotpToken} />
        )}
      </div>
    </main>
  )
}

function SignInForm({ onTotp }: { onTotp: (totpToken: string) => void }) {
  const navigate = useNavigate()
  // What the server said, as opposed to what the fields say about themselves.
  const [error, setError] = useState('')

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

      {error && (
        <p role="alert" className="text-danger px-0.5 text-meta whitespace-pre-line">
          {error}
        </p>
      )}

      <form.AppForm>
        <form.SubmitButton
          label="Sign in"
          busyLabel="Signing in…"
          size="lg"
          className="mt-1.5 w-full"
        />
      </form.AppForm>
    </form>
  )
}

/** The second step of signing in, for an account that turned TOTP on. */
function TotpForm({ totpToken, onBack }: { totpToken: string; onBack: () => void }) {
  const navigate = useNavigate()
  // What the server said, as opposed to what the field says about itself.
  const [error, setError] = useState('')
  // A backup code is longer than six digits and has letters: it gets a plain field.
  const [backup, setBackup] = useState(false)

  const form = useAppForm({
    defaultValues: { code: '' },
    validationLogic: checked,
    validators: { onDynamic: TotpCodeSchema },
    onSubmit: async ({ value }) => {
      setError('')
      try {
        await verifyTotp(totpToken, value.code.replace(/\s/g, ''))
        await navigate({ to: HOME_PATH, replace: true })
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Verification failed. Try again.')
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
        className={cn(textLink, 'self-start')}
        onClick={() => {
          setBackup((value) => !value)
          setError('')
          form.reset()
        }}
      >
        {backup ? 'Use a code from the app' : 'Use a backup code'}
      </button>

      {error && (
        <p role="alert" className="text-danger px-0.5 text-meta whitespace-pre-line">
          {error}
        </p>
      )}

      <form.AppForm>
        <form.SubmitButton
          label="Verify"
          busyLabel="Verifying…"
          size="lg"
          className="mt-1.5 w-full"
        />
      </form.AppForm>

      <button type="button" className={cn(textLink, 'self-center')} onClick={onBack}>
        Back to sign in
      </button>
    </form>
  )
}

const textLink =
  'text-muted-foreground hover:text-foreground text-meta underline-offset-4 hover:underline'
