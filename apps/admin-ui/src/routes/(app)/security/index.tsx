import { createFileRoute } from '@tanstack/react-router'

import Activity from '@/components/block/security/activity'
import IPBlocks from '@/components/block/security/ip-blocks'
import Passkeys from '@/components/block/security/passkeys'
import Sessions from '@/components/block/security/sessions'
import TwoFactor from '@/components/block/security/two-factor'
import Page from '@/components/layout/page'

export const Route = createFileRoute('/(app)/security/')({
  component: RouteComponent,
})

/** The signed-in super user's own account: how it signs in, where, and when; and who may not. */
function RouteComponent() {
  return (
    <Page
      title="Security"
      description="How this account signs in, where it is signed in, and when."
      className="gap-4 sm:pb-5"
    >
      <div className="flex flex-col gap-[22px]">
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <TwoFactor />
          <Passkeys />
        </div>
        <Sessions />
        <Activity />
        <IPBlocks />
      </div>
    </Page>
  )
}
