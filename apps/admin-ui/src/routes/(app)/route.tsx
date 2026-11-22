import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'

import SidebarLayout from '@/components/layout/sidebar/layout'
import { isSuperUser, signOut, SUPER_USER_QUERY_KEY } from '@/lib/auth/email-auth'
import { requireSession } from '@/lib/auth/handler'
import { SIGN_IN_PATH } from '@/lib/constants/auth'

export const Route = createFileRoute('/(app)')({
  // Every admin page needs a signed-in super user; anyone else is signed out.
  beforeLoad: async ({ context: { queryClient } }) => {
    requireSession(queryClient)

    const superUser = await queryClient.ensureQueryData({
      queryKey: SUPER_USER_QUERY_KEY,
      queryFn: isSuperUser,
      staleTime: Infinity,
    })
    if (!superUser) {
      // A failed sign-out (nothing was signed in on the panel's own
      // session) must not keep a signed-out visitor from the sign-in page.
      try {
        await signOut()
      } catch {
        // There was nothing to sign out of; that is the point.
      }
      queryClient.clear()
      throw redirect({ to: SIGN_IN_PATH, replace: true })
    }
  },
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <SidebarLayout>
      <Outlet />
    </SidebarLayout>
  )
}
