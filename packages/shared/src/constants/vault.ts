import { capitalizeFirstLetter } from '../string'

/** Item types this app can create and edit; the API also knows identity. */
export const ITEM_TYPES = [
  'login',
  'passkey',
  'authenticator',
  'secure_note',
  'card',
  'contact',
] as const

export type ItemType = (typeof ITEM_TYPES)[number]

export const ItemTypeOptions = ITEM_TYPES.map((type) => ({
  label: capitalizeFirstLetter(type),
  value: type,
}))

/**
 * Types sharing the login field set, so one can become the other on edit
 * without losing fields. A card's or a contact's fields would be orphaned.
 */
export const CONVERTIBLE_TYPES: readonly ItemType[] = ['login', 'passkey']

export const ConvertibleTypeOptions = ItemTypeOptions.filter((option) =>
  CONVERTIBLE_TYPES.includes(option.value)
)

/** What an item is called under its name. */
export const ITEM_TYPE_LABEL: Record<string, string> = {
  login: 'Login',
  passkey: 'Passkey',
  authenticator: 'Authenticator',
  secure_note: 'Secure note',
  card: 'Card',
  contact: 'Contact',
}

/**
 * A contact's fields, in the order the forms and the detail show them. A
 * wide one takes a whole row of the form.
 */
export const CONTACT_FIELDS = [
  { key: 'firstName', label: 'First name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'company', label: 'Company', wide: true },
  { key: 'address', label: 'Address', wide: true },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State / province' },
  { key: 'postalCode', label: 'Postal code' },
  { key: 'country', label: 'Country' },
] as const

export type ContactField = (typeof CONTACT_FIELDS)[number]['key']

/**
 * A payment card's fields, in the order the forms and the detail show them. A
 * secret one is masked until revealed, like a password.
 */
export const CARD_FIELDS = [
  { key: 'cardholder', label: 'Cardholder name', wide: true },
  { key: 'number', label: 'Card number', wide: true, secret: true },
  { key: 'expiry', label: 'Expiry (MM/YY)' },
  { key: 'code', label: 'Security code', secret: true },
] as const

export type CardField = (typeof CARD_FIELDS)[number]['key']

/** Roles an item can be shared with; the owner's own role is `owner`. */
export const SHARE_ROLES = ['viewer', 'editor'] as const

export const ShareRoleOptions = SHARE_ROLES.map((role) => ({
  label: capitalizeFirstLetter(role),
  value: role,
}))

export const ITEM_ROLE_OWNER = 'owner'

/**
 * Minutes after which an unlocked vault locks itself: without a click or a
 * key in the web app, without opening the popup in the extension.
 */
export const AUTO_LOCK_MINUTES = 15
