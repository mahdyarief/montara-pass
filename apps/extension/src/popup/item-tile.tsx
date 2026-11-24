import type { VaultItem } from '@montara-pass/shared/types/vault'

import { itemIcon } from '@montara-pass/shared/crypto/vault'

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
  const icon = item.type === 'login' || item.type === 'passkey' ? itemIcon(item.secret) : null
  const Icon = TYPE_ICON[item.type] ?? NoteIcon

  const className = ['tile', large && 'tile-large', icon && 'tile-favicon']
    .filter(Boolean)
    .join(' ')

  return <span className={className}>{icon ? <img src={icon} alt="" /> : <Icon />}</span>
}
