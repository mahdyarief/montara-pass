import type { QueryClient } from '@tanstack/react-query'

import { TanStackDevtools } from '@tanstack/react-devtools'
import { ReactQueryDevtoolsPanel } from '@tanstack/react-query-devtools'
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { NuqsAdapter } from 'nuqs/adapters/tanstack-router'

import EmptyState from '@/components/block/common/empty-state'
import { Toaster } from '@/components/ui/sonner'

/**
 * Root layout component that serves as the main wrapper for the application.
 *
 * Routing conventions:
 * - Use brackets for route grouping: (group)
 * - Prefix with `-` to ignore: -directory/ or -file.tsx
 * - File-based routing supported: e.g. users.add.tsx creates /users/add
 *
 * @see https://tanstack.com/router/latest/docs/framework/react/routing/routing-concepts
 */
const RootLayout = () => (
  <>
    <NuqsAdapter>
      <Outlet />
    </NuqsAdapter>
    <Toaster position="bottom-center" />

    {import.meta.env.DEV && (
      <TanStackDevtools
        config={{
          position: 'bottom-right',
        }}
        plugins={[
          {
            name: 'Tanstack Router',
            render: <TanStackRouterDevtoolsPanel />,
          },
          {
            name: 'Tanstack Query',
            render: <ReactQueryDevtoolsPanel />,
          },
        ]}
      />
    )}
  </>
)

export interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: () => (
    <div className="p-5 sm:p-8">
      <EmptyState title="Page not found" description="There is no page at this address." />
    </div>
  ),
  errorComponent: ({ error }) => (
    <div className="p-5 sm:p-8">
      <EmptyState
        error
        title="Something went wrong"
        description={error instanceof Error ? error.message : 'Reload the page to try again.'}
      />
    </div>
  ),
})
