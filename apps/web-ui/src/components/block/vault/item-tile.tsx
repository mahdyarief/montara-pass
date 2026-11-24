import type { VaultItem } from '@montara-pass/shared/types/vault'

import { cn } from '@montara-pass/shared/cn'
import { itemTileVisual } from '@montara-pass/shared/item'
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

/** An item's square: a brand mark, the icon saved with an item, or a line icon without one. */
export default function ItemTile({ item, large }: { item: VaultItem; large?: boolean }) {
  const visual = itemTileVisual(item)
  const Icon = TYPE_ICON[item.type] ?? IconNote

  return (
    <span
      className={cn(
        // On the page's own tone, so a favicon reads on any surface.
        'bg-background text-foreground inline-flex shrink-0 items-center justify-center border',
        large ? 'size-11 rounded-xl' : 'size-8 rounded-md',
        visual.kind === 'favicon' && (large ? 'p-1.5' : 'p-1')
      )}
    >
      {visual.kind === 'brand' ? (
        <img src={visual.src} alt="" className={large ? 'size-6' : 'size-[18px]'} />
      ) : visual.kind === 'favicon' ? (
        <img src={visual.src} alt="" className="size-full object-contain" />
      ) : (
        <Icon className={large ? 'size-5' : 'size-4'} />
      )}
    </span>
  )
}
