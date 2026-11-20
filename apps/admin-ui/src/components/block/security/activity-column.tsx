import { cn } from '@montara-pass/shared/cn'
import { useMemo } from 'react'

import type { Models } from '@/lib/api/models'
import type { AppColumnDef } from '@/types/column'

import { formatDateTime, formatUtc } from '@/lib/date'
import { deviceName, ipKind } from '@/lib/string'

import { columnMeta, OrderHeader } from '../common/react-table'
import { IconTile, QuietAction } from './section'
import { DeviceIcon } from './sessions'

type ColumnType = AppColumnDef<Models.Activity>

const sub = 'text-muted-foreground font-mono text-label tracking-[0.2px]'

/** An item comes by type only: the admin holds no vault to read its name from. */
const SOME_ITEM: Record<string, string> = {
  login: 'a login',
  secure_note: 'a secure note',
  card: 'a card',
  contact: 'a contact',
}

/** The row as a sentence, such as "You shared a login with Ana as viewer". */
function describe(row: Models.Activity, meId: string): string {
  const who = (user: Models.Activity['actor'], start: boolean) =>
    user.id === meId ? (start ? 'You' : 'you') : user.name || user.email
  const actor = who(row.actor, true)
  const subject = row.subject ? who(row.subject, false) : 'someone'
  const item = SOME_ITEM[row.item_type ?? ''] || 'an item'

  switch (row.action) {
    case 'sign_in':
      return `${actor} signed in`
    case 'item_created':
      return `${actor} created ${item}`
    case 'item_updated':
      return `${actor} changed ${item}`
    case 'item_trashed':
      return `${actor} moved ${item} to the trash`
    case 'item_restored':
      return `${actor} restored ${item} from the trash`
    case 'item_deleted':
      return `${actor} deleted ${item} for good`
    case 'item_shared':
      return `${actor} shared ${item} with ${subject}${row.role ? ` as ${row.role}` : ''}`
    case 'item_role_changed':
      return `${actor} made ${subject} ${row.role === 'editor' ? 'an editor' : 'a viewer'} of ${item}`
    case 'item_member_removed':
      return row.subject?.id === row.actor.id
        ? `${actor} left ${item}`
        : `${actor} removed ${subject} from ${item}`
    default:
      return `${actor} did something to ${item}`
  }
}

type ActivityColumnProps = {
  /** The reader: "You" in the sentences. */
  meId: string
  /** The live sessions, which say whether a sign-in's device is still signed in. */
  sessions: Models.Device[] | undefined
}

/** The audit log's columns: the device, its address, what was done, when, and its details. */
export function ActivityColumn({ meId, sessions }: ActivityColumnProps) {
  return useMemo<ColumnType[]>(() => {
    /**
     * Where a sign-in stands now. The log row and its session are written
     * together, milliseconds apart and in different offsets, so the session is
     * the nearest one with the same address and browser; a session later
     * signed in from the same pair does not answer for this one.
     */
    const nearestSession = (row: Models.Activity) => {
      const at = new Date(row.created_at).getTime()
      let best: Models.Device | undefined
      let bestGap = Number.POSITIVE_INFINITY
      for (const session of sessions ?? []) {
        if (session.ip !== row.ip || session.user_agent !== row.user_agent) continue
        const gap = Math.abs(new Date(session.created_at).getTime() - at)
        if (gap < bestGap) {
          best = session
          bestGap = gap
        }
      }
      return best && bestGap < 60_000 ? best : undefined
    }

    const standing = (row: Models.Activity) => {
      const live = nearestSession(row)
      if (!live) return 'Signed out'
      return live.current ? 'This device' : 'Signed in'
    }

    return [
      {
        id: 'device',
        header: 'Device',
        cell: ({ row }) => {
          const signIn = row.original.action === 'sign_in'
          return (
            <Pair
              icon={signIn ? <DeviceIcon userAgent={row.original.user_agent} /> : null}
              title={signIn ? deviceName(row.original.user_agent) || 'Unknown device' : '—'}
              note={signIn ? standing(row.original) : 'Not a sign-in'}
            />
          )
        },
        meta: columnMeta({ width: '@min-[880px]:w-[296px]' }),
      },
      {
        accessorKey: 'ip',
        header: 'IP address',
        cell: ({ row }) => (
          <Pair
            mono
            title={row.original.ip ?? '—'}
            note={row.original.ip ? ipKind(row.original.ip) : ''}
          />
        ),
        meta: columnMeta({ width: 'w-[216px]', hide: 'wide' }),
      },
      {
        accessorKey: 'action',
        header: 'Activity',
        cell: ({ row }) => (
          <Pair
            title={describe(row.original, meId)}
            note={row.original.action === 'sign_in' ? 'Sign-in' : 'Vault item'}
          />
        ),
        meta: columnMeta({ width: 'w-[276px]', hide: 'wide' }),
      },
      {
        accessorKey: 'created_at',
        header: () => <OrderHeader label="When" order="newest first" />,
        cell: ({ row }) => {
          const when = formatUtc(row.original.created_at)
          return <Pair mono title={when.date} note={when.time} />
        },
        meta: columnMeta({ width: 'w-px @min-[880px]:w-[296px]', hide: 'narrow' }),
      },
      {
        id: 'details',
        header: 'Action',
        cell: ({ row }) => {
          const expanded = row.getIsExpanded()
          // The row's own sentence follows the label, so ten buttons do not
          // all answer to "Details".
          const when = formatUtc(row.original.created_at)
          return (
            <QuietAction small aria-expanded={expanded} onClick={() => row.toggleExpanded()}>
              {expanded ? 'Hide details' : 'Details'}
              <span className="sr-only">
                {`: ${describe(row.original, meId)}, ${when.date} ${when.time}`}
              </span>
            </QuietAction>
          )
        },
        meta: {
          ...columnMeta({ width: 'w-px @min-[880px]:w-auto' }),
          expandedContent: (row) => <Details row={row} sentence={describe(row, meId)} />,
        },
      },
    ]
  }, [meId, sessions])
}

/** A cell's value over one muted monospace line; an icon tile before it where there is one. */
function Pair({
  icon,
  title,
  note,
  mono,
}: {
  icon?: React.ReactNode
  title: string
  note: string
  mono?: boolean
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {icon && <IconTile inTable>{icon}</IconTile>}
      <div className="flex min-w-0 flex-col gap-px">
        <span
          title={title}
          className={cn(
            // A narrow table wraps it, so the whole value can be read without a pointer to hover.
            'truncate @max-[560px]:whitespace-normal @max-[560px]:[overflow-wrap:anywhere]',
            mono
              ? 'font-mono text-xs tracking-[0.2px] tabular-nums'
              : 'text-meta leading-[1.4] font-semibold'
          )}
        >
          {title}
        </span>
        {note && <span className={sub}>{note}</span>}
      </div>
    </div>
  )
}

/** Everything the row was cut down from: the sentence, the local time, and the whole User-Agent. */
function Details({ row, sentence }: { row: Models.Activity; sentence: string }) {
  return (
    <dl className="bg-background/40 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 px-5 py-3 text-xs">
      <dt className="text-muted-foreground">Activity</dt>
      <dd>{sentence}</dd>
      <dt className="text-muted-foreground">Local time</dt>
      <dd className="font-mono tabular-nums">{formatDateTime(row.created_at)}</dd>
      <dt className="text-muted-foreground">IP address</dt>
      <dd className="font-mono">{row.ip ? `${row.ip} (${ipKind(row.ip)})` : '—'}</dd>
      <dt className="text-muted-foreground">User-Agent</dt>
      <dd className="font-mono break-all">{row.user_agent ?? '—'}</dd>
    </dl>
  )
}
