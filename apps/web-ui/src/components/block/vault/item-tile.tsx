import type { VaultItem } from '@montara-pass/shared/types/vault'

import { brandOf } from '@montara-pass/shared/brands'
import { cn } from '@montara-pass/shared/cn'
import { itemIcon } from '@montara-pass/shared/crypto/vault'
import {
  IconAuth2fa,
  IconCreditCard,
  IconFingerprint,
  IconKey,
  IconNote,
  IconUser,
} from '@tabler/icons-react'

/** The line icon per item type; any other type gets the note. */
const TYPE_ICON: Record<string, typeof IconNote> = {
  login: IconKey,
  passkey: IconFingerprint,
  authenticator: IconAuth2fa,
  contact: IconUser,
  card: IconCreditCard,
}

/** An item's square: the icon saved with a login, or a line icon without one. */
export default function ItemTile({ item, large }: { item: VaultItem; large?: boolean }) {
  // An authenticator shows its provider's logo when it is a known one.
  const mark = item.type === 'authenticator' ? brandOf(item.secret?.name)?.icon : undefined
  const icon =
    !mark && (item.type === 'login' || item.type === 'passkey' || item.type === 'authenticator')
      ? itemIcon(item.secret)
      : null
  const Icon = TYPE_ICON[item.type] ?? IconNote

  return (
    <span
      className={cn(
        // On the page's own tone, so a favicon reads on any surface.
        'bg-background text-foreground inline-flex shrink-0 items-center justify-center border',
        large ? 'size-11 rounded-xl' : 'size-8 rounded-md',
        icon && (large ? 'p-1.5' : 'p-1')
      )}
    >
      {mark ? (
        <img src={mark} alt="" className={large ? 'size-6' : 'size-[18px]'} />
      ) : icon ? (
        <img src={icon} alt="" className="size-full object-contain" />
      ) : (
        <Icon className={large ? 'size-5' : 'size-4'} />
      )}
    </span>
  )
}
