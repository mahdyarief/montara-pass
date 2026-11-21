import { deviceName } from '@montara-pass/shared/activity'
import { formatDateTime } from '@montara-pass/shared/date'
import { IconDeviceDesktop, IconDeviceMobile, IconLogout } from '@tabler/icons-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'

import type { Models } from '@/lib/api/models'

import StatusBadge from '@/components/block/common/status-badge'
import { caption } from '@/components/layout/page'
import { Skeleton } from '@/components/ui/skeleton'
import { useSignOut } from '@/hooks/use-sign-out'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'
import { formatStampShort } from '@/lib/date'

import ConfirmAction from './confirm-action'
import SecuritySection, { IconTile, QuietAction } from './section'

const name = (device: Models.Device) => deviceName(device.user_agent) || 'Unknown device'

/** A phone or tablet by its User-Agent; anything else is drawn as a desktop. */
export const isMobile = (userAgent: string | null) =>
  /Android|iPhone|iPad|Mobile/.test(userAgent ?? '')

export function DeviceIcon({ userAgent }: { userAgent: string | null }) {
  const Icon = isMobile(userAgent) ? IconDeviceMobile : IconDeviceDesktop
  return <Icon aria-hidden className="text-muted-foreground size-3.5" />
}

/**
 * The sessions signed in to the account, and revoking them: a lost laptop, or
 * a sign-in nobody recognises. This one is signed out instead, which also
 * clears this browser.
 */
export default function Sessions() {
  const { data, isPending, error } = useQuery(queries.sessions.list())
  const revoke = useMutation(queries.sessions.revoke())
  const revokeOthers = useMutation(queries.sessions.revokeOthers())
  const signOut = useSignOut()
  const devices = data ?? []
  const others = devices.filter((d) => !d.current).length
  const busy = revoke.isPending || revokeOthers.isPending

  // The question is the dialog's; a failure is said where the list is.
  const revokeOne = async (device: Models.Device) => {
    try {
      await revoke.mutateAsync(device.id)
      toast.success(`Signed out of ${name(device)}`)
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    }
  }

  const revokeRest = async () => {
    try {
      await revokeOthers.mutateAsync()
      toast.success('Signed out of every other device')
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    }
  }

  return (
    <SecuritySection
      id="sessions"
      title="Active sessions"
      description="Every device signed in to this account, most recently active first."
      action={data && <span className={caption}>{devices.length} active</span>}
    >
      {isPending ? (
        <div className="flex min-h-[59px] items-center px-5">
          <Skeleton className="h-4 w-48" />
        </div>
      ) : error ? (
        <p role="alert" className="text-danger px-5 py-3.5 text-meta">
          {axiosErrorMessage(error)}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y p-0">
          {devices.map((device) => {
            const label = name(device)
            const from = device.ip ?? 'an unknown address'
            return (
              <li key={device.id} className="flex items-center gap-3 px-5 pt-[13px] pb-3">
                <IconTile size={30}>
                  <DeviceIcon userAgent={device.user_agent} />
                </IconTile>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-meta truncate font-semibold">{label}</span>
                    {device.current && (
                      <StatusBadge tone="good" size="sm" className="py-0.5">
                        This device
                      </StatusBadge>
                    )}
                  </span>
                  {/* Two sessions from one address are told apart by when, so
                      a narrow row keeps the time whole and drops what repeats:
                      the address, and the words for what the line is. */}
                  <span
                    title={`Last active ${formatDateTime(device.updated_at)}${device.ip ? ` · ${device.ip}` : ''}`}
                    className="text-muted-foreground truncate font-mono text-label tracking-[0.2px] tabular-nums"
                  >
                    <span className="sm:hidden">{formatStampShort(device.updated_at)}</span>
                    <span className="hidden sm:inline">
                      {[`Last active ${formatDateTime(device.updated_at)}`, device.ip]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </div>
                {device.current ? (
                  <ConfirmAction
                    trigger={
                      <QuietAction aria-label="Sign out of this device">
                        <IconLogout />
                        Sign out
                      </QuietAction>
                    }
                    title="Sign out of this device?"
                    description="This browser forgets the session and goes back to sign-in. It needs the account password to come back."
                    confirm="Sign out"
                    cancel="Stay signed in"
                    onConfirm={signOut}
                  />
                ) : (
                  <ConfirmAction
                    trigger={
                      <QuietAction
                        aria-label={`Revoke the session on ${label}, last active from ${from} at ${formatDateTime(device.updated_at)}`}
                        disabled={busy}
                      >
                        <IconLogout />
                        Revoke
                      </QuietAction>
                    }
                    title={`Revoke ${label}?`}
                    description="That device is signed out at once and needs the account password to sign in again."
                    confirm="Revoke"
                    cancel="Keep the session"
                    onConfirm={() => revokeOne(device)}
                  />
                )}
              </li>
            )
          })}
          {others > 1 && (
            <li className="flex justify-end px-5 py-3">
              <ConfirmAction
                trigger={<QuietAction disabled={busy}>Revoke all other sessions</QuietAction>}
                title="Revoke every other session?"
                description="Every device but this one is signed out at once. Each needs the account password to sign in again."
                confirm="Revoke all"
                cancel="Keep them"
                onConfirm={revokeRest}
              />
            </li>
          )}
        </ul>
      )}
    </SecuritySection>
  )
}
