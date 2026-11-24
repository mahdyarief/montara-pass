import type { VaultItem } from '@montara-pass/shared/types/vault'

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
  const icon = item.type === 'login' || item.type === 'passkey' ? itemIcon(item.secret) : null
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
      {icon ? (
        <img src={icon} alt="" className="size-full object-contain" />
      ) : (
        <Icon className={large ? 'size-5' : 'size-4'} />
      )}
    </span>
  )
}
