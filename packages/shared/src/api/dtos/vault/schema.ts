import z from 'zod'

import {
  CONTACT_FIELDS,
  ITEM_TYPES,
  SHARE_ROLES,
  type CardField,
  type ContactField,
} from '../../../constants/vault'
import { parseOtpauth } from '../../../totp'
import { optionalString, requiredEnum, requiredString } from '../../../validation'

// Two kinds of schema live here. The *Form* schemas validate what the user
// types, in the clear. The *Request* types describe what actually leaves the
// browser: ciphertext and wrapped keys as base64 (see crypto/vault.ts).

/** Minimum length of a master password. It is the only thing protecting the vault. */
export const MIN_MASTER_PASSWORD_LENGTH = 12

const masterPassword = (attribute: string) =>
  requiredString(attribute).min(
    MIN_MASTER_PASSWORD_LENGTH,
    `The ${attribute} must be at least ${MIN_MASTER_PASSWORD_LENGTH} characters.`
  )

export const UnlockFormSchema = z.object({
  master_password: requiredString('master password'),
})

export const SetupVaultFormSchema = z
  .object({
    master_password: masterPassword('master password'),
    confirm_password: requiredString('confirmation'),
  })
  .refine((value) => value.master_password === value.confirm_password, {
    message: 'The confirmation does not match the master password.',
    path: ['confirm_password'],
  })

/**
 * Changing the master password. The server asks for the account password too:
 * an access token alone must not be enough to replace the one wrapped copy of
 * the vault key. An account without one (Google or OIDC only) gives none.
 */
export const changeMasterPasswordFormSchema = (hasAccountPassword = true) =>
  z
    .object({
      account_password: hasAccountPassword ? requiredString('account password') : z.string(),
      current_password: requiredString('current master password'),
      master_password: masterPassword('new master password'),
      confirm_password: requiredString('confirmation'),
    })
    .refine((value) => value.master_password === value.confirm_password, {
      message: 'The confirmation does not match the new master password.',
      path: ['confirm_password'],
    })

export type ChangeMasterPasswordFormDto = z.infer<ReturnType<typeof changeMasterPasswordFormSchema>>

/**
 * Exporting or importing the vault: the master password again, then the
 * passphrase the file is sealed with, typed twice.
 */
export const TransferFormSchema = z
  .object({
    master_password: requiredString('master password'),
    passphrase: masterPassword('passphrase'),
    confirm_passphrase: requiredString('confirmation'),
  })
  .refine((value) => value.passphrase === value.confirm_passphrase, {
    message: 'The confirmation does not match the passphrase.',
    path: ['confirm_passphrase'],
  })

export type TransferFormDto = z.infer<typeof TransferFormSchema>

export const FolderFormSchema = z.object({
  name: requiredString('name').max(100, 'The name must be at most 100 characters.'),
})

export type FolderFormDto = z.infer<typeof FolderFormSchema>

export const ItemFormSchema = z.object({
  type: requiredEnum(ITEM_TYPES, 'type'),
  name: requiredString('name').max(200, 'The name must be at most 200 characters.'),
  username: optionalString('username'),
  password: optionalString('password'),
  url: optionalString('url'),
  notes: optionalString('notes'),
  /** An authenticator's setup key, or the otpauth:// link its QR code holds. */
  totp: optionalString('setup key'),
  // '' means "no folder"; a select cannot hold null.
  folder_id: optionalString('folder'),
})

/** A contact's fields, all optional, under `contact.` in the item form. */
const ContactFormSchema = z.object(
  Object.fromEntries(
    CONTACT_FIELDS.map(({ key, label }) => [key, optionalString(label.toLowerCase())])
  ) as Record<ContactField, ReturnType<typeof optionalString>>
)

/** A field that is either empty or matches `pattern` once spaces and dashes are gone. */
const optionalPattern = (attribute: string, pattern: RegExp, message: string) =>
  optionalString(attribute).refine((value) => !value || pattern.test(value.replace(/[\s-]/g, '')), {
    message,
  })

/** A card's fields, all optional, under `card.` in the item form. */
const CardFormSchema = z.object({
  cardholder: optionalString('cardholder name'),
  number: optionalPattern('card number', /^\d{12,19}$/, 'The card number must be 12 to 19 digits.'),
  expiry: optionalPattern('expiry', /^(0[1-9]|1[0-2])\/\d{2}$/, 'The expiry must be MM/YY.'),
  code: optionalPattern('security code', /^\d{3,4}$/, 'The security code must be 3 or 4 digits.'),
} satisfies Record<CardField, z.ZodType>)

/**
 * The item form's fields, with the switch that keeps a secure note blurred
 * until shown, a contact's fields and a card's. Without the checks across
 * fields, so a form can `.pick()` from it.
 */
export const ItemEditFieldsSchema = ItemFormSchema.extend({
  visible: z.boolean(),
  contact: ContactFormSchema,
  card: CardFormSchema,
})

/** The item form: an authenticator cannot be saved without a valid setup key. */
export const ItemEditFormSchema = ItemEditFieldsSchema.superRefine((value, ctx) => {
  if (value.type !== 'authenticator') return
  const totp = value.totp?.trim() ?? ''
  if (!totp) {
    ctx.addIssue({ code: 'custom', path: ['totp'], message: 'The setup key is required.' })
  } else if (!parseOtpauth(totp)) {
    ctx.addIssue({
      code: 'custom',
      path: ['totp'],
      message: 'The setup key must be a base32 key or an otpauth://totp/ link.',
    })
  }
})

export type ItemEditFormDto = z.infer<typeof ItemEditFormSchema>

export const ShareFormSchema = z.object({
  email: requiredString('email').email('email must be a valid email address').toLowerCase(),
  role: requiredEnum(SHARE_ROLES, 'role'),
})

export type ShareFormDto = z.infer<typeof ShareFormSchema>

/** KDF parameters and the vault key they protect; they change together. */
export type KDFRequest = {
  kdf_salt: string
  kdf_memory_kib: number
  kdf_iterations: number
  kdf_parallelism: number
  encrypted_vault_key: string
}

/** PUT /v1/keys: a new master password, with the account password. */
export type KDFUpdateRequest = KDFRequest & {
  password: string
}

export type UserKeysRequest = KDFRequest & {
  public_key: string
  encrypted_private_key: string
}

export type FolderRequest = {
  encrypted_name: string
}

export type ItemCreateRequest = {
  id?: string
  type: string
  cipher_version?: number
  encrypted_data: string
  encrypted_item_key: string
  folder_id?: string | null
  favorite?: boolean
}

export type ItemUpdateRequest = {
  type?: string
  cipher_version?: number
  encrypted_data: string
  revision: number
}

export type ItemPlacementRequest = {
  folder_id: string | null
  favorite: boolean
}

export type ItemShareRequest = {
  user_id: string
  role: string
  encrypted_item_key: string
}

export type ItemRotateKeyRequest = {
  cipher_version?: number
  encrypted_data: string
  revision: number
  member_keys: { user_id: string; encrypted_item_key: string }[]
}

export type ItemListParams = {
  offset?: number
  limit?: number
  folder_id?: string
  type?: string
  trashed?: boolean
  /** Only the items the user starred. */
  favorite?: boolean
}
