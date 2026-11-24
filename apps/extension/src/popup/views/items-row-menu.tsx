import type { VaultItem } from '@montara-pass/shared/types/vault'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'

import { COMMUNITY } from '@montara-pass/shared/constants/edition'
import { currentTotpCode } from '@montara-pass/shared/totp'

import type { FolderOption } from './item-form'

import {
  ArrowLeftIcon,
  CardIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  FolderIcon,
  FolderMinusIcon,
  KeyIcon,
  PencilIcon,
  ShareIcon,
  TimerIcon,
  TrashIcon,
  UserIcon,
} from '../icons'

/** The open menu of a row: whose it is, where it hangs, and which of its two pages shows. */
export interface RowMenu {
  id: string
  style: CSSProperties
  page: 'actions' | 'folders'
}

/** What a row's menu offers to copy, for each kind of item. */
function copyActions(item: VaultItem) {
  const secret = item.secret!
  switch (item.type) {
    case 'login':
      return [
        { label: 'Copy username', Icon: UserIcon, value: secret.username, what: 'username' },
        { label: 'Copy password', Icon: KeyIcon, value: secret.password, what: 'password' },
      ]
    case 'passkey':
      return [{ label: 'Copy username', Icon: UserIcon, value: secret.username, what: 'username' }]
    case 'authenticator':
      // The URI: the code of this moment is made when it is copied, below.
      return [{ label: 'Copy code', Icon: TimerIcon, value: secret.totp, what: 'code' }]
    case 'card':
      return [
        {
          label: 'Copy card number',
          Icon: CardIcon,
          value: secret.card?.number,
          what: 'card number',
        },
      ]
    case 'contact':
      return [{ label: 'Copy email', Icon: CopyIcon, value: secret.contact?.email, what: 'email' }]
    default:
      return [{ label: 'Copy note', Icon: CopyIcon, value: secret.notes, what: 'note' }]
  }
}

/** Up and down walk the choices of the menu. */
function walkMenu(e: ReactKeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()

  const choices = [...e.currentTarget.querySelectorAll('button')]
  const next =
    choices.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1)
  choices[(next + choices.length) % choices.length]?.focus()
}

interface ItemsRowMenuProps {
  rowMenu: RowMenu
  menuItem: VaultItem
  rowMenuRef: RefObject<HTMLDivElement | null>
  folders: FolderOption[]
  setRowMenu: (next: RowMenu | null) => void
  onCopy: (value: string | undefined, what: string) => void
  onPlace: (item: VaultItem, folderId: string | null, done: string) => void
  onOpenSub: (mode: 'edit' | 'share', id: string) => void
  onTrash: (item: VaultItem) => void
}

export function ItemsRowMenu({
  rowMenu,
  menuItem,
  rowMenuRef,
  folders,
  setRowMenu,
  onCopy,
  onPlace,
  onOpenSub,
  onTrash,
}: ItemsRowMenuProps) {
  return (
    <div
      className="menu row-menu"
      role="menu"
      tabIndex={-1}
      aria-label={`Actions for ${menuItem.secret!.name}`}
      style={rowMenu.style}
      ref={rowMenuRef}
      onKeyDown={walkMenu}
    >
      {rowMenu.page === 'folders' ? (
        <>
          <button
            role="menuitem"
            className="menu-item"
            onClick={() => setRowMenu({ ...rowMenu, page: 'actions' })}
          >
            <ArrowLeftIcon />
            Back
          </button>
          <hr className="menu-rule" />
          {folders.length === 0 && (
            <p className="muted menu-note">No folders yet. Make one in the web app.</p>
          )}
          {folders.map((folder) => (
            <button
              key={folder.id}
              role="menuitemradio"
              aria-checked={folder.id === menuItem.folder_id}
              className="menu-item"
              onClick={() => onPlace(menuItem, folder.id, `Moved to ${folder.name}`)}
            >
              {folder.id === menuItem.folder_id ? <CheckIcon /> : <FolderIcon />}
              <span className="menu-label">{folder.name}</span>
            </button>
          ))}
        </>
      ) : (
        <>
          {copyActions(menuItem).map(({ label, Icon, value, what }) => (
            <button
              key={what}
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setRowMenu(null)
                // A code is made when it is copied: the one in the list may be about to change.
                if (what === 'code')
                  void currentTotpCode(value).then(
                    (code) => onCopy(code, what),
                    () => onCopy(undefined, what)
                  )
                else onCopy(value, what)
              }}
            >
              <Icon />
              {label}
            </button>
          ))}

          <hr className="menu-rule" />
          <button
            role="menuitem"
            className="menu-item"
            onClick={() => setRowMenu({ ...rowMenu, page: 'folders' })}
          >
            <FolderIcon />
            Move to folder
            {/* It opens the list of folders rather than doing something. */}
            <ChevronRightIcon className="menu-more" />
          </button>
          {menuItem.folder_id && (
            <button
              role="menuitem"
              className="menu-item"
              onClick={() => onPlace(menuItem, null, 'Removed from its folder')}
            >
              <FolderMinusIcon />
              Remove from folder
            </button>
          )}

          {menuItem.role !== 'viewer' && (
            <button
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setRowMenu(null)
                onOpenSub('edit', menuItem.id)
              }}
            >
              <PencilIcon />
              Edit
            </button>
          )}

          {/* Only the owner hands an item on, or throws it away. */}
          {menuItem.role === 'owner' && (
            <>
              {!COMMUNITY && (
                <button
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setRowMenu(null)
                    onOpenSub('share', menuItem.id)
                  }}
                >
                  <ShareIcon />
                  Share
                </button>
              )}
              <hr className="menu-rule" />
              <button
                role="menuitem"
                className="menu-item menu-danger"
                onClick={() => onTrash(menuItem)}
              >
                <TrashIcon />
                Move to trash
              </button>
            </>
          )}
        </>
      )}
    </div>
  )
}
