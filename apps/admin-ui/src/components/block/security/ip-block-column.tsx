import { ipKind } from '@montara-pass/shared/activity'
import { IconBan } from '@tabler/icons-react'
import { useMutation } from '@tanstack/react-query'
import { useMemo } from 'react'
import { toast } from 'sonner'

import type { Models } from '@/lib/api/models'
import type { AppColumnDef } from '@/types/column'

import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'
import { formatStamp } from '@/lib/date'

import { columnMeta, OrderHeader } from '../common/react-table'
import ConfirmAction from './confirm-action'
import { IconTile, QuietAction } from './section'

type ColumnType = AppColumnDef<Models.IPBlock>

const sub = 'text-muted-foreground font-mono text-label tracking-[0.2px]'

/** The blocked addresses' columns: the address, whom it holds for, why, since when, and the way out. */
export function IPBlockColumn() {
  return useMemo<ColumnType[]>(
    () => [
      {
        id: 'actions',
        header: () => <span className="sr-only">Action</span>,
        cell: ({ row }) => <ActionCell block={row.original} />,
        meta: columnMeta({ width: 'w-px' }),
      },
      {
        accessorKey: 'ip',
        header: 'Address',
        cell: ({ row }) => <Address ip={row.original.ip} />,
        meta: columnMeta({ width: '@min-[880px]:w-[220px]' }),
      },
      {
        id: 'scope',
        header: 'Scope',
        // The middleware refuses the address whoever it signs in as.
        cell: () => (
          <span className="bg-panel text-muted-foreground inline-block rounded-sm px-2 py-[3px] font-mono text-micro leading-[14px] tracking-[0.2px] whitespace-nowrap">
            All accounts
          </span>
        ),
        meta: columnMeta({ width: 'w-[150px]', hide: 'wide' }),
      },
      {
        accessorKey: 'reason',
        header: 'Reason',
        cell: ({ row }) => <Reason block={row.original} />,
        meta: columnMeta({ width: '@min-[880px]:w-auto', hide: 'wide' }),
      },
      {
        accessorKey: 'created_at',
        header: () => <OrderHeader label="Blocked" order="newest first" />,
        cell: ({ row }) => <Blocked block={row.original} />,
        meta: columnMeta({ width: 'w-px @min-[880px]:w-[190px]', hide: 'narrow' }),
      },
    ],
    []
  )
}

/** Lifting a block, once asked: sign-ins from the address are let through at once. */
function ActionCell({ block }: { block: Models.IPBlock }) {
  const lift = useMutation(queries.ipBlocks.lift())

  const onLift = async () => {
    try {
      await lift.mutateAsync(block.id)
      toast.success(`${block.ip} is unblocked`)
    } catch (err) {
      toast.error(axiosErrorMessage(err))
    }
  }

  return (
    <ConfirmAction
      trigger={
        <QuietAction small aria-label={`Unblock ${block.ip}`} disabled={lift.isPending}>
          {lift.isPending ? 'Unblocking…' : 'Unblock'}
        </QuietAction>
      }
      title={`Unblock ${block.ip}?`}
      description="Sign-ins from this address are let through at once, including the failed ones the block was made from."
      confirm="Unblock"
      cancel="Keep it blocked"
      onConfirm={onLift}
    />
  )
}

function Address({ ip }: { ip: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <IconTile inTable>
        <IconBan aria-hidden className="text-warn size-[13px]" />
      </IconTile>
      <div className="flex min-w-0 flex-col gap-px">
        <span className="truncate font-mono text-meta font-medium tracking-[0.2px]">{ip}</span>
        <span className={sub}>{ipKind(ip)}</span>
      </div>
    </div>
  )
}

function Reason({ block }: { block: Models.IPBlock }) {
  return (
    <div className="flex min-w-0 flex-col gap-px">
      <span className="truncate text-meta leading-[1.4]">
        {block.reason ?? (block.source === 'auto' ? 'Repeated failed requests' : 'No reason given')}
      </span>
      <span className={sub}>
        {block.blocked_until ? `Ends ${formatStamp(block.blocked_until)}` : 'Never ends'}
      </span>
    </div>
  )
}

function Blocked({ block }: { block: Models.IPBlock }) {
  return (
    <div className="flex flex-col gap-px whitespace-nowrap">
      <span className="font-mono text-xs tracking-[0.2px] tabular-nums">
        {formatStamp(block.created_at)}
      </span>
      <span className={sub}>{block.source === 'manual' ? 'By hand' : 'Automatic'}</span>
    </div>
  )
}
