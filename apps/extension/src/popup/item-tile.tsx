import type { VaultItem } from '@montara-pass/shared/types/vault'

import { itemTileVisual } from '@montara-pass/shared/item'

import { CardIcon, FingerprintIcon, KeyholeIcon, NoteIcon, TimerIcon, UserIcon } from './icons'

/** The line icon per item type; any other type gets the note. */
const TYPE_ICON: Record<string, typeof NoteIcon> = {
  login: KeyholeIcon,
  passkey: FingerprintIcon,
  authenticator: TimerIcon,
  contact: UserIcon,
  card: CardIcon,
}

/** An item's square: the icon saved with a login, or a line icon without one. */
export function ItemTile({ item, large }: { item: VaultItem; large?: boolean }) {
  const visual = itemTileVisual(item)
  const Icon = TYPE_ICON[item.type] ?? NoteIcon

  const className = ['tile', large && 'tile-large', visual.kind === 'favicon' && 'tile-favicon']
    .filter(Boolean)
    .join(' ')

  return (
    <span className={className}>
      {visual.kind === 'brand' ? (
        <img src={visual.src} alt="" className="tile-brand" />
      ) : visual.kind === 'favicon' ? (
        <img src={visual.src} alt="" />
      ) : (
        <Icon />
      )}
    </span>
  )
}
