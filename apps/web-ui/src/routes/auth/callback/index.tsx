import { redirectErrorMessage } from '@montara-pass/shared/auth/redirect'
import { errorMessage } from '@montara-pass/shared/string'
import { IconLoader2 } from '@tabler/icons-react'
import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router'

import AuthShell, { authLink } from '@/components/block/auth/auth-shell'
import TotpForm from '@/components/block/auth/totp-form'
import { clearPendingRedirectSignIn, completeRedirectSignIn } from '@/lib/auth/redirect-auth'
import { HOME_PATH, SIGN_IN_PATH } from '@/lib/constants/auth'

interface CallbackSearch {
  /** The API's reason, when the sign-in failed at the provider or after it. */
  error?: string
  /** Set when the account has TOTP on: the sign-in waits for its second step. */
  totp?: boolean
}

/**
 * Where Google sends the browser back, through the
 * API's callback. Signed in: the session cookie becomes tokens and the
 * vault gate takes over (master password or passkey). With TOTP on, the
 * second step comes first; its pending token is in an HttpOnly cookie, so
 * the form sends none. Outside (auth): the step must show for a browser the
 * guard would count as signed out.
 */
export const Route = createFileRoute('/auth/callback/')({
  validateSearch: (search: Record<string, unknown>): CallbackSearch => ({
    error: typeof search.error === 'string' && search.error ? search.error : undefined,
    totp: search.totp === 1 || search.totp === '1' ? true : undefined,
  }),
  beforeLoad: async ({ search }) => {
    if (search.error || search.totp) {
      clearPendingRedirectSignIn()
      return { failed: '' }
    }
    try {
      await completeRedirectSignIn()
    } catch (error) {
      return { failed: errorMessage(error, 'The sign-in did not finish.') }
    }
    throw redirect({ to: HOME_PATH, replace: true })
  },
  pendingComponent: () => (
    <main className="bg-background flex min-h-svh items-center justify-center">
      <IconLoader2 className="text-muted-foreground size-5 animate-spin" aria-label="Signing in" />
    </main>
  ),
  component: RedirectCallback,
})

function RedirectCallback() {
  const navigate = useNavigate()
  const { error, totp } = Route.useSearch()
  const { failed } = Route.useRouteContext()

  if (totp) {
    return <TotpForm onBack={() => void navigate({ to: SIGN_IN_PATH, replace: true })} />
  }

  return (
    <AuthShell
      title="Sign-in did not finish"
      note={error ? redirectErrorMessage(error) : failed}
      foot={
        <Link to={SIGN_IN_PATH} replace className={authLink}>
          Back to sign in
        </Link>
      }
    >
      {null}
    </AuthShell>
  )
}
