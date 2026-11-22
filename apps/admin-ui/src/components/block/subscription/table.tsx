import { IconRefresh, IconRepeat } from '@tabler/icons-react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { SUBSCRIPTION_STATUSES } from '@/lib/api/models/billing'
import { queries } from '@/lib/api/queries'

import BillingTable from '../billing/table'
import { SubscriptionColumn } from './column'

export default function SubscriptionTable() {
  const sync = useMutation(queries.subscriptions.sync())

  const onSync = async () => {
    try {
      const { updated } = await sync.mutateAsync()
      toast.success(
        updated === 0
          ? 'Subscriptions synced: all match Lemon Squeezy.'
          : `Subscriptions synced: ${updated} updated.`
      )
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    }
  }

  return (
    <BillingTable
      title="Subscriptions"
      description="Every customer's subscriptions. Lemon Squeezy renews them until they are cancelled there; sync if one looks out of date."
      noun="subscriptions"
      emptyNote="A subscription is listed here once a customer starts one."
      icon={IconRepeat}
      statuses={SUBSCRIPTION_STATUSES}
      hint="Lemon Squeezy renews subscriptions. Sync when one looks out of date."
      query={queries.subscriptions.list}
      actions={
        <Button
          size="xs"
          // ml-auto keeps it at the far end when the toolbar wraps it onto its own line.
          className="ml-auto h-(--control-h-sm) gap-1.5 rounded-sm px-2.5 text-label font-semibold [&_svg]:size-3.5"
          disabled={sync.isPending}
          onClick={() => void onSync()}
        >
          <IconRefresh />
          {/* The label changes while it works: nothing spins. */}
          {sync.isPending ? 'Syncing…' : 'Sync'}
        </Button>
      }
      useColumns={SubscriptionColumn}
    />
  )
}
