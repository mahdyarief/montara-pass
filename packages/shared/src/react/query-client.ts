import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'

// One query client per app (each app bundles its own copy of this module).
// createElement rather than JSX keeps this a .ts file, which the package's
// "./*" export resolves.

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,
    },
  },
})

/** The app's single query client, shared with the router context. */
export function getQueryClient() {
  return queryClient
}

export default function ReactQueryProvider({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children)
}
