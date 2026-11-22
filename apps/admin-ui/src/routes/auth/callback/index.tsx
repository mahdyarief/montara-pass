import { redirectErrorMessage } from '@montara-pass/shared/auth/redirect'
import { IconLoader2 } from '@tabler/icons-react'
import { createFileRoute, Link, redirect, useLocation, useNavigate } from '@tanstack/react-router'

import AuthCard, { textLink } from '@/components/block/auth/auth-card'
import TotpForm from '@/components/block/auth/totp-form'
import { clearPendingOidcSignIn, completeOidcSignIn } from '@/lib/auth/redirect-auth'
import { HOME_PATH } from '@/lib/constants/auth'

/**
 * What the API's callback added to this page's URL: error, the API's reason
 * when the sign-in failed at the provider or after it; totp, set when the
 * account has TOTP on and the sign-in waits for its second step. Read from
 * the location rather than declared with validateSearch, which would narrow
 * every untyped Link's search in the app.
 */
function callbackSearch(search: Record<string, unknown>) {
  return {
    error: typeof search.error === 'string' && search.error ? search.error : undefined,
    totp: search.totp === 1 || search.totp === '1',
  }
}

/**
 * Where the OIDC provider sends the browser back, through the API's
 * callback on this origin. Signed in: the session cookie becomes tokens,
 * and only a super user stays signed in. With TOTP on, the second step
 * comes first; its pending token is in an HttpOnly cookie.
 */
export const Route = createFileRoute('/auth/callback/')({
  beforeLoad: async ({ location }) => {
    const { error, totp } = callbackSearch(location.search as Record<string, unknown>)
    if (error || totp) {
      clearPendingOidcSignIn()
      return { failed: '' }
    }
    try {
      await completeOidcSignIn()
    } catch (error) {
      return { failed: error instanceof Error ? error.message : 'The sign-in did not finish.' }
    }
    throw redirect({ to: HOME_PATH, replace: true })
  },
  pendingComponent: () => (
    <main className="bg-background flex min-h-svh items-center justify-center">
      <IconLoader2 className="text-muted-foreground size-5 animate-spin" aria-label="Signing in" />
    </main>
  ),
  component: RouteComponent,
})

function RouteComponent() {
  const navigate = useNavigate()
  const { error, totp } = callbackSearch(useLocation().search as Record<string, unknown>)
  const { failed } = Route.useRouteContext()

  if (totp) {
    return (
      <AuthCard
        title="Two-step verification"
        note="Enter the 6-digit code from your authenticator app, or one of your backup codes."
      >
        <TotpForm onBack={() => void navigate({ to: '/sign-in', replace: true })} />
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Sign-in did not finish" note={error ? redirectErrorMessage(error) : failed}>
      <Link to="/sign-in" replace className={`${textLink} self-center`}>
        Back to sign in
      </Link>
    </AuthCard>
  )
}
