import { createFileRoute, Outlet, useLocation } from '@tanstack/react-router'

import ErrorBoundary from '@/components/block/common/error-boundary'
import VaultGate from '@/components/block/vault/vault-gate'
import Shell from '@/components/layout/shell'
import { Button } from '@/components/ui/button'
import { requireSession } from '@/lib/auth/handler'

/**
 * Every route under (app) needs a signed-in user and an unlocked vault. The
 * gate stands outside the shell: locked, there is nowhere in it to go.
 */
export const Route = createFileRoute('/(app)')({
  beforeLoad: () => requireSession(),
  component: RouteComponent,
  errorComponent: ({ reset }) => (
    <main className="bg-background flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="flex max-w-[44ch] flex-col gap-1">
        <p className="text-[15px] font-semibold">Something went wrong</p>
        <p className="text-muted-foreground text-[13px]">
          This view ran into an unexpected error. Try again or reload the page.
        </p>
      </div>
      <Button size="sm" onClick={reset}>
        Try again
      </Button>
    </main>
  ),
})

function RouteComponent() {
  const pathname = useLocation({ select: (location) => location.pathname })

  return (
    <ErrorBoundary>
      <VaultGate>
        <Shell>
          <ErrorBoundary key={pathname}>
            <Outlet />
          </ErrorBoundary>
        </Shell>
      </VaultGate>
    </ErrorBoundary>
  )
}
