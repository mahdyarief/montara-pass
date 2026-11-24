import { CARD_FIELDS, CONTACT_FIELDS, type CardField, type ContactField } from '../constants/vault'

/**
 * A passkey kept with a login. The extension makes it when a site asks for
 * one, and signs that site's challenges with it (apps/extension/src/lib/passkey.ts).
 */
export interface Passkey {
  /** The name the site knows the credential by, as base64url. */
  credentialId: string
  /** The relying party it was made for: the only one it signs for. */
  rpId: string
  /** The account id the site gave, as base64url. */
  userHandle: string
  /** The ES256 private key: PKCS#8, as base64url. */
  privateKey: string
}

/** What an item holds once decrypted. `type` decides which fields are used. */
export interface ItemSecret {
  name: string
  username?: string
  password?: string
  url?: string
  notes?: string
  /**
   * The site's icon as a PNG data URL, put there by the extension when the
   * login is saved. '' means the site was asked and has none.
   */
  icon?: string
  /**
   * False for a secure note that is shown blurred until it is revealed.
   * Missing means visible.
   */
  visible?: boolean
  /**
   * An authenticator item's TOTP secret, as a canonical otpauth://totp/ URI
   * (see totp.ts). The code it makes rotates every period.
   */
  totp?: string
  /** The passkey for the site, when the extension made one. */
  passkey?: Passkey
  /** A contact's details; only the fields filled in are kept. */
  contact?: Contact
  /** A payment card's details; only the fields filled in are kept. */
  card?: Card
}

export type Contact = Partial<Record<ContactField, string>>

export type Card = Partial<Record<CardField, string>>

/** Every field of a group, '' where it has none: what a form starts from. */
function formFields<K extends string>(
  fields: readonly { key: K }[],
  values: Partial<Record<K, string>> | undefined
): Record<K, string> {
  return Object.fromEntries(fields.map(({ key }) => [key, values?.[key] ?? ''])) as Record<
    K,
    string
  >
}

/** The filled fields of a group, or undefined when none is. */
function filledFields<T extends Partial<Record<string, string>>>(
  fields: T | undefined
): T | undefined {
  const filled = Object.entries(fields ?? {}).filter(([, value]) => value?.trim())
  return filled.length ? (Object.fromEntries(filled) as T) : undefined
}

export const contactFields = (contact: Contact | undefined) => formFields(CONTACT_FIELDS, contact)

export const toContact = (fields: Contact | undefined) => filledFields(fields)

export const cardFields = (card: Card | undefined) => formFields(CARD_FIELDS, card)

export const toCard = (fields: Card | undefined) => filledFields(fields)

/** A card number as lists show it, its last four digits only; undefined without them. */
export function cardEnding(number: unknown): string | undefined {
  // Decrypted JSON is only typed, not checked: a field may not be a string.
  const digits = typeof number === 'string' ? number.replace(/\D/g, '') : ''
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : undefined
}

/**
 * Whether a lowercased search term is in an item's name, username, website or
 * email: what a search looks in, in the web app and the extension alike.
 */
export function matchesSearch(secret: ItemSecret | null | undefined, term: string): boolean {
  // Decrypted JSON is only typed, not checked, and a shared item's was written
  // by someone else: a field may not be a string.
  return [secret?.name, secret?.username, secret?.url, secret?.contact?.email].some(
    (value: unknown) => typeof value === 'string' && value.toLowerCase().includes(term)
  )
}

/**
 * The icon to show for an item, or null. Only a PNG data URL is accepted: a
 * shared item comes from someone else, and an address there would make this
 * client call it.
 */
export function itemIcon(secret: ItemSecret | null | undefined): string | null {
  return typeof secret?.icon === 'string' && secret.icon.startsWith('data:image/png;base64,')
    ? secret.icon
    : null
}

/**
 * What an edit carries over from the secret it replaces, because the form
 * that made it has no field for it: the icon saved for the site, unless the
 * site changed, whether a note is hidden, and the passkey, which names its
 * own site and would be lost for good.
 */
export function keepUnedited(
  next: ItemSecret,
  previous: ItemSecret | null | undefined
): ItemSecret {
  return {
    ...next,
    ...(previous?.passkey ? { passkey: previous.passkey } : {}),
    ...(previous?.icon !== undefined && next.url === previous.url ? { icon: previous.icon } : {}),
    ...(previous?.visible !== undefined && next.visible === undefined
      ? { visible: previous.visible }
      : {}),
  }
}
