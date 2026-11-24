import type { ItemEditFormDto } from './api/dtos/vault/schema'
import type { ItemSecret } from './crypto/vault'
import type { VaultItem } from './types/vault'

import { brandOf } from './brands'
import { ITEM_TYPE_LABEL } from './constants/vault'
import { cardEnding, itemIcon, toCard, toContact } from './crypto/vault'
import { parseOtpauth, type Totp } from './totp'
import { maskUsername } from './username'

// How an item reads in a list or its detail, and what an item form saves:
// the same in the web app and the extension.

/** Stands for a password that is not shown, whatever its length. */
export const MASK = '••••••••••••'

/** When something happened to an item, to the minute: the seconds say nothing. */
export const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * A row's second line: the username (masked, so a glance over the shoulder
 * does not take it), an email or a card ending, else the item's type. The
 * item's detail shows the username in full. '' for an item that could not
 * be decrypted.
 */
export function itemSubtitle(item: VaultItem): string {
  if (!item.secret) return ''
  if (item.type === 'login' || item.type === 'passkey' || item.type === 'authenticator') {
    const username = typeof item.secret.username === 'string' ? item.secret.username.trim() : ''
    if (username) return maskUsername(username)
    return item.type === 'authenticator' ? 'No account' : 'No username'
  }
  if (
    item.type === 'contact' &&
    typeof item.secret.contact?.email === 'string' &&
    item.secret.contact.email
  ) {
    return item.secret.contact.email
  }
  if (item.type === 'card') return cardEnding(item.secret.card?.number) ?? ITEM_TYPE_LABEL.card
  return ITEM_TYPE_LABEL[item.type]
}

export type ItemTileVisual =
  | { kind: 'brand'; src: string }
  | { kind: 'favicon'; src: string }
  | { kind: 'type' }

/** The graphic an item tile shows: a bundled brand mark, a saved favicon, or the item-type icon. */
export function itemTileVisual(item: Pick<VaultItem, 'type' | 'secret'>): ItemTileVisual {
  if (item.type === 'authenticator') {
    const mark = brandOf(item.secret?.name)?.icon
    if (mark) return { kind: 'brand', src: mark }
  }
  if (item.type === 'login' || item.type === 'passkey' || item.type === 'authenticator') {
    const icon = itemIcon(item.secret)
    if (icon) return { kind: 'favicon', src: icon }
  }
  return { kind: 'type' }
}

/**
 * Form fields populated from a scanned TOTP QR code. Existing non-blank
 * `name`, `username`, and `url` values are preserved.
 */
export function scannedTotpFields(
  totp: Totp,
  current?: { name?: string; username?: string; url?: string }
): { totp: string; name?: string; username?: string; url?: string } {
  const domain = brandOf(totp.issuer)?.domain
  return {
    totp: totp.uri,
    ...(!current?.name?.trim() && totp.issuer ? { name: totp.issuer } : {}),
    ...(!current?.username?.trim() && totp.account ? { username: totp.account } : {}),
    ...(!current?.url?.trim() && domain ? { url: `https://${domain}` } : {}),
  }
}

/** A card field as shown: a hidden one is masked, a hidden number down to its last four digits. */
export function cardFieldText(key: string, value: string, masked: boolean): string {
  if (typeof value !== 'string') return masked ? MASK : ''
  if (!masked) return value
  if (key === 'number') return cardEnding(value) ?? MASK
  return MASK
}

/** What an item form saves, by the item's type: only the fields that type has. */
export function toSecret(value: ItemEditFormDto): ItemSecret {
  if (value.type === 'secure_note') {
    return {
      name: value.name,
      notes: value.notes,
      // Only "hidden" is written down; a note is visible without it.
      ...(value.visible ? {} : { visible: false }),
    }
  }
  if (value.type === 'contact') {
    return { name: value.name, contact: toContact(value.contact), notes: value.notes }
  }
  if (value.type === 'card') {
    return { name: value.name, card: toCard(value.card), notes: value.notes }
  }
  if (value.type === 'authenticator') {
    // Kept as the canonical URI, whether a link was scanned or a key typed.
    const totp = parseOtpauth(value.totp ?? '')?.uri
    return { name: value.name, username: value.username, totp, url: value.url, notes: value.notes }
  }
  if (value.type === 'passkey') {
    // A passkey item is a login without a password; the credential itself,
    // when the extension made one, is kept by keepUnedited on edit.
    return { name: value.name, username: value.username, url: value.url, notes: value.notes }
  }
  return {
    name: value.name,
    username: value.username,
    password: value.password,
    url: value.url,
    notes: value.notes,
  }
}
