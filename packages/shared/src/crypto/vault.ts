import type { ItemRotateKeyRequest, KDFRequest, UserKeysRequest } from '../api/dtos/vault/schema'
import type { Models } from '../api/models'

import { CARD_FIELDS, CONTACT_FIELDS, type CardField, type ContactField } from '../constants/vault'
import {
  generateKeyPair,
  importPrivateKey,
  importPublicKey,
  unwrapWithPrivateKey,
  wrapForPublicKey,
} from './asymmetric'
import { fromBase64, randomBytes, toBase64, utf8Decode, utf8Encode } from './encoding'
import { DEFAULT_KDF_PARAMS, deriveMasterKey, KDF_SALT_LENGTH, type KDFParams } from './kdf'
import { AES_KEY_LENGTH, importAesKey, open, seal } from './symmetric'

/*
 * The vault's key hierarchy, all of it on the client:
 *
 *   master password --Argon2id--> master key
 *   master key      --unwraps-->  vault key      (encrypts folder names and the private key)
 *   private key     --unwraps-->  item key       (one per item, wrapped once per member)
 *   item key        --decrypts--> item content
 *
 * The server stores only the wrapped and encrypted forms, so it can serve and
 * share the vault without being able to read it.
 */

/** The keys of an unlocked vault. They live in memory only (lib/stores/vault.ts). */
export interface VaultKeys {
  vaultKey: CryptoKey
  privateKey: CryptoKey
  publicKey: CryptoKey
}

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
  return secret?.icon?.startsWith('data:image/png;base64,') ? secret.icon : null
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

export class WrongMasterPasswordError extends Error {
  constructor() {
    super('The master password is incorrect.')
    this.name = 'WrongMasterPasswordError'
  }
}

async function wrapVaultKey(
  masterPassword: string,
  vaultKey: Uint8Array<ArrayBuffer>
): Promise<KDFRequest> {
  const salt = randomBytes(KDF_SALT_LENGTH)
  const masterKey = await deriveMasterKey(masterPassword, salt, DEFAULT_KDF_PARAMS)

  return {
    kdf_salt: toBase64(salt),
    kdf_memory_kib: DEFAULT_KDF_PARAMS.memoryKiB,
    kdf_iterations: DEFAULT_KDF_PARAMS.iterations,
    kdf_parallelism: DEFAULT_KDF_PARAMS.parallelism,
    encrypted_vault_key: toBase64(await seal(masterKey, vaultKey)),
  }
}

/** Open the vault key with the master password; throws when it is wrong. */
async function unwrapVaultKey(
  masterPassword: string,
  keys: Models.UserKeys
): Promise<Uint8Array<ArrayBuffer>> {
  const params: KDFParams = {
    memoryKiB: keys.kdf_memory_kib,
    iterations: keys.kdf_iterations,
    parallelism: keys.kdf_parallelism,
  }
  const masterKey = await deriveMasterKey(masterPassword, fromBase64(keys.kdf_salt), params)

  try {
    return await open(masterKey, fromBase64(keys.encrypted_vault_key))
  } catch {
    throw new WrongMasterPasswordError()
  }
}

/**
 * Create a new user's key set: what POST /v1/keys stores, and the unlocked
 * keys to start working with.
 */
export async function createUserKeys(
  masterPassword: string
): Promise<{ request: UserKeysRequest; keys: VaultKeys }> {
  const vaultKeyRaw = randomBytes(AES_KEY_LENGTH)
  const [kdf, pair, vaultKey] = await Promise.all([
    wrapVaultKey(masterPassword, vaultKeyRaw),
    generateKeyPair(),
    importAesKey(vaultKeyRaw),
  ])

  const [encryptedPrivateKey, privateKey, publicKey] = await Promise.all([
    seal(vaultKey, pair.privateKey),
    importPrivateKey(pair.privateKey),
    importPublicKey(pair.publicKey),
  ])

  return {
    request: {
      ...kdf,
      public_key: toBase64(pair.publicKey),
      encrypted_private_key: toBase64(encryptedPrivateKey),
    },
    keys: { vaultKey, privateKey, publicKey },
  }
}

/**
 * The unlocked keys as bytes, base64-encoded. The web app never holds them in
 * this form; the browser extension does, because its popup is torn down every
 * time it closes and the only place it can keep the keys in between is the
 * browser's in-memory session storage, which stores strings.
 */
export interface VaultMaterial {
  vaultKey: string
  /** PKCS#8. */
  privateKey: string
  /** SPKI. */
  publicKey: string
}

/** Open the vault's keys with the master password; throws WrongMasterPasswordError. */
export async function unlockVaultMaterial(
  masterPassword: string,
  keys: Models.UserKeys
): Promise<VaultMaterial> {
  return materialFromVaultKey(await unwrapVaultKey(masterPassword, keys), keys)
}

async function materialFromVaultKey(
  vaultKeyRaw: Uint8Array<ArrayBuffer>,
  keys: Models.UserKeys
): Promise<VaultMaterial> {
  const vaultKey = await importAesKey(vaultKeyRaw)
  const privateKeyRaw = await open(vaultKey, fromBase64(keys.encrypted_private_key))

  return {
    vaultKey: toBase64(vaultKeyRaw),
    privateKey: toBase64(privateKeyRaw),
    publicKey: keys.public_key,
  }
}

/** Import key material as keys that cannot be exported again. */
export async function importVaultMaterial(material: VaultMaterial): Promise<VaultKeys> {
  const [vaultKey, privateKey, publicKey] = await Promise.all([
    importAesKey(fromBase64(material.vaultKey)),
    importPrivateKey(fromBase64(material.privateKey)),
    importPublicKey(fromBase64(material.publicKey)),
  ])
  return { vaultKey, privateKey, publicKey }
}

/** Unlock a vault with the master password; throws WrongMasterPasswordError. */
export async function unlockVault(
  masterPassword: string,
  keys: Models.UserKeys
): Promise<VaultKeys> {
  return importVaultMaterial(await unlockVaultMaterial(masterPassword, keys))
}

/*
 * A passkey on the account can open the vault too, where its authenticator
 * has the PRF extension (auth/passkey.ts): the vault key is sealed a second
 * time, under a key derived from the passkey's PRF output, which only that
 * authenticator can give again. The server keeps the sealed copy with the
 * passkey and never sees the PRF output. Changing the master password leaves
 * the vault key, and so these copies, as they are.
 */

const PASSKEY_KEY_INFO = utf8Encode('montara-pass passkey vault key v1')

/** The AES key a passkey's PRF output seals the vault key under. */
async function passkeyKey(prf: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: PASSKEY_KEY_INFO },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/**
 * The vault key as bytes, opened with the master password, to seal for a
 * new passkey: an unlocked vault holds it only as a key that cannot be
 * exported. Throws WrongMasterPasswordError.
 */
export function vaultKeyForPasskey(
  masterPassword: string,
  keys: Models.UserKeys
): Promise<Uint8Array<ArrayBuffer>> {
  return unwrapVaultKey(masterPassword, keys)
}

/** Seal the vault key under a passkey's PRF output, for the server to keep with it. */
export async function sealVaultKeyForPasskey(
  vaultKeyRaw: Uint8Array<ArrayBuffer>,
  prf: Uint8Array<ArrayBuffer>
): Promise<string> {
  return toBase64(await seal(await passkeyKey(prf), vaultKeyRaw))
}

export class WrongPasskeyError extends Error {
  constructor() {
    super('This passkey cannot unlock the vault. Use your master password.')
    this.name = 'WrongPasskeyError'
  }
}

/** Open the vault's keys with a passkey's PRF output; throws WrongPasskeyError. */
export async function unlockVaultMaterialWithPasskey(
  prf: Uint8Array<ArrayBuffer>,
  encryptedVaultKey: string,
  keys: Models.UserKeys
): Promise<VaultMaterial> {
  let vaultKeyRaw: Uint8Array<ArrayBuffer>
  try {
    vaultKeyRaw = await open(await passkeyKey(prf), fromBase64(encryptedVaultKey))
  } catch {
    throw new WrongPasskeyError()
  }
  return materialFromVaultKey(vaultKeyRaw, keys)
}

/** Unlock a vault with a passkey's PRF output; throws WrongPasskeyError. */
export async function unlockVaultWithPasskey(
  prf: Uint8Array<ArrayBuffer>,
  encryptedVaultKey: string,
  keys: Models.UserKeys
): Promise<VaultKeys> {
  return importVaultMaterial(await unlockVaultMaterialWithPasskey(prf, encryptedVaultKey, keys))
}

/**
 * Re-wrap the vault key under a new master password. Nothing else in the
 * vault changes, which is why the vault key exists.
 */
export async function changeMasterPassword(
  currentPassword: string,
  newPassword: string,
  keys: Models.UserKeys
): Promise<KDFRequest> {
  return wrapVaultKey(newPassword, await unwrapVaultKey(currentPassword, keys))
}

export async function encryptFolderName(keys: VaultKeys, name: string): Promise<string> {
  return toBase64(await seal(keys.vaultKey, utf8Encode(name)))
}

export async function decryptFolderName(keys: VaultKeys, encryptedName: string): Promise<string> {
  return utf8Decode(await open(keys.vaultKey, fromBase64(encryptedName)))
}

async function sealSecret(itemKey: Uint8Array<ArrayBuffer>, secret: ItemSecret): Promise<string> {
  const key = await importAesKey(itemKey)
  return toBase64(await seal(key, utf8Encode(JSON.stringify(secret))))
}

/** The raw item key of an item the user is a member of. */
function unwrapItemKey(keys: VaultKeys, item: Models.Item): Promise<Uint8Array<ArrayBuffer>> {
  return unwrapWithPrivateKey(keys.privateKey, fromBase64(item.encrypted_item_key))
}

/** Encrypt a new item under a fresh item key, wrapped for its owner. */
export async function encryptNewItem(
  keys: VaultKeys,
  secret: ItemSecret
): Promise<{ encrypted_data: string; encrypted_item_key: string }> {
  const itemKey = randomBytes(AES_KEY_LENGTH)
  const [encryptedData, wrappedKey] = await Promise.all([
    sealSecret(itemKey, secret),
    wrapForPublicKey(keys.publicKey, itemKey),
  ])
  return { encrypted_data: encryptedData, encrypted_item_key: toBase64(wrappedKey) }
}

/** Re-encrypt an edited item under its existing item key. */
export async function encryptItemUpdate(
  keys: VaultKeys,
  item: Models.Item,
  secret: ItemSecret
): Promise<string> {
  return sealSecret(await unwrapItemKey(keys, item), secret)
}

export async function decryptItem(keys: VaultKeys, item: Models.Item): Promise<ItemSecret> {
  const key = await importAesKey(await unwrapItemKey(keys, item))
  const plaintext = await open(key, fromBase64(item.encrypted_data))
  return JSON.parse(utf8Decode(plaintext)) as ItemSecret
}

/** Wrap an item's key for the user it is being shared with. */
export async function wrapItemKeyFor(
  keys: VaultKeys,
  item: Models.Item,
  recipient: Models.PublicKey
): Promise<string> {
  const [itemKey, publicKey] = await Promise.all([
    unwrapItemKey(keys, item),
    importPublicKey(fromBase64(recipient.public_key)),
  ])
  return toBase64(await wrapForPublicKey(publicKey, itemKey))
}

/**
 * Re-encrypt an item under a new item key for the members that are left
 * after someone was removed, who may still hold the old key.
 */
export async function rotateItemKey(
  item: Models.Item,
  secret: ItemSecret,
  members: Models.PublicKey[]
): Promise<ItemRotateKeyRequest> {
  const itemKey = randomBytes(AES_KEY_LENGTH)

  const memberKeys = await Promise.all(
    members.map(async (member) => {
      const publicKey = await importPublicKey(fromBase64(member.public_key))
      return {
        user_id: member.user_id,
        encrypted_item_key: toBase64(await wrapForPublicKey(publicKey, itemKey)),
      }
    })
  )

  return {
    encrypted_data: await sealSecret(itemKey, secret),
    revision: item.revision,
    member_keys: memberKeys,
  }
}
