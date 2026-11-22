import type { QueryClient } from '@tanstack/react-query'

import { createRootRouteWithContext, Outlet } from '@tanstack/react-router'

import EmptyState from '@/components/block/common/empty-state'
import ErrorBoundary from '@/components/block/common/error-boundary'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'

/**
 * The root layout around every route.
 *
 * Routing conventions:
 * - Parentheses group routes without adding a URL segment: (app), (auth)
 * - A `-` prefix keeps a file or directory out of the route tree
 *
 * @see https://tanstack.com/router/latest/docs/framework/react/routing/routing-concepts
 */
const RootLayout = () => (
  <>
    <ErrorBoundary>
      <Outlet />
    </ErrorBoundary>
    <Toaster position="bottom-center" />
  </>
)

interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  errorComponent: ({ reset }) => (
    <main className="bg-background flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="flex max-w-[44ch] flex-col gap-1">
        <p className="text-[15px] font-semibold">Something went wrong</p>
        <p className="text-muted-foreground text-[13px]">
          The page ran into an unexpected error. Try again or reload the page.
        </p>
      </div>
      <Button size="sm" onClick={reset}>
        Try again
      </Button>
    </main>
  ),
  notFoundComponent: () => (
    <main className="bg-background flex min-h-svh items-center justify-center p-6">
      <EmptyState
        framed={false}
        title="Page not found"
        description="Nothing lives at this address. Check it, or go back to where you were."
      />
    </main>
  ),
})
