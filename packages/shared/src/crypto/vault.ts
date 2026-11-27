import type { ItemRotateKeyRequest, KDFRequest, UserKeysRequest } from '../api/dtos/vault/schema'
import type { Models } from '../api/models'

import { ItemSecretSchema } from '../vault-export'
import {
  derivePublicKeyFromPrivateKey,
  generateKeyPair,
  importPrivateKey,
  importPublicKey,
  publicKeyFingerprint,
  unwrapWithPrivateKey,
  wrapForPublicKey,
} from './asymmetric'
import { fromBase64, randomBytes, toBase64, utf8Decode, utf8Encode } from './encoding'
import { DEFAULT_KDF_PARAMS, deriveMasterKey, KDF_SALT_LENGTH, type KDFParams } from './kdf'
import { AES_KEY_LENGTH, importAesKey, open, seal } from './symmetric'
import {
  cardEnding,
  cardFields,
  contactFields,
  itemIcon,
  keepUnedited,
  matchesSearch,
  toCard,
  toContact,
  type Card,
  type Contact,
  type ItemSecret,
  type Passkey,
} from './vault-secret'

export {
  cardEnding,
  cardFields,
  contactFields,
  itemIcon,
  keepUnedited,
  matchesSearch,
  publicKeyFingerprint,
  toCard,
  toContact,
  type Card,
  type Contact,
  type ItemSecret,
  type Passkey,
}

export const LEGACY_CIPHER_VERSION = 1
export const V2_CIPHER_VERSION = 2
export const CURRENT_CIPHER_VERSION = 3

const PRIVATE_KEY_AAD = utf8Encode('montara-pass:private-key:v2')
const FOLDER_NAME_AAD = utf8Encode('montara-pass:folder-name:v2')
const LEGACY_FOLDER_MAX_BYTES = 400
const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true })

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  let diff = 0
  for (let i = 0; i < a.byteLength; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

function itemAadV2(type: string): Uint8Array<ArrayBuffer> {
  if (typeof type !== 'string' || !type) {
    throw new Error('Item type is required for cipher version 2.')
  }
  return utf8Encode(`item:v2:${type}`)
}

function itemAadV3(id: string, type: string): Uint8Array<ArrayBuffer> {
  if (typeof id !== 'string' || !id) {
    throw new Error('Item id is required for cipher version 3.')
  }
  if (typeof type !== 'string' || !type) {
    throw new Error('Item type is required for cipher version 3.')
  }
  return utf8Encode(`item:v3:${id}:${type}`)
}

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
    seal(vaultKey, pair.privateKey, PRIVATE_KEY_AAD),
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

async function openPrivateKey(
  vaultKey: CryptoKey,
  encryptedPrivateKey: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return await open(vaultKey, encryptedPrivateKey, PRIVATE_KEY_AAD)
  } catch {
    // Backwards compatibility for legacy v1 accounts whose private key was
    // sealed without domain-separation AAD.
    return open(vaultKey, encryptedPrivateKey)
  }
}

async function materialFromVaultKey(
  vaultKeyRaw: Uint8Array<ArrayBuffer>,
  keys: Models.UserKeys
): Promise<VaultMaterial> {
  const vaultKey = await importAesKey(vaultKeyRaw)
  const privateKeyRaw = await openPrivateKey(vaultKey, fromBase64(keys.encrypted_private_key))
  const derivedPublicKey = await derivePublicKeyFromPrivateKey(privateKeyRaw)

  let serverPublicKey: Uint8Array<ArrayBuffer>
  try {
    serverPublicKey = fromBase64(keys.public_key)
  } catch {
    throw new Error('Vault public key does not match the encrypted private key.')
  }
  if (!bytesEqual(derivedPublicKey, serverPublicKey)) {
    throw new Error('Vault public key does not match the encrypted private key.')
  }

  return {
    vaultKey: toBase64(vaultKeyRaw),
    privateKey: toBase64(privateKeyRaw),
    publicKey: toBase64(derivedPublicKey),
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
  return toBase64(await seal(keys.vaultKey, utf8Encode(name), FOLDER_NAME_AAD))
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export async function decryptFolderName(keys: VaultKeys, encryptedName: string): Promise<string> {
  const bytes = fromBase64(encryptedName)
  try {
    return utf8Decode(await open(keys.vaultKey, bytes, FOLDER_NAME_AAD))
  } catch {
    // Backwards compatibility for legacy v1 folder names sealed without AAD.
    // Reject binary or control-character payloads so a transplanted legacy v1
    // encrypted_private_key (DER PKCS#8) cannot decrypt as a folder name.
    const plaintext = await open(keys.vaultKey, bytes)
    if (plaintext.byteLength > LEGACY_FOLDER_MAX_BYTES) {
      throw new Error('Invalid folder name payload.')
    }
    const decoded = strictUtf8Decoder.decode(plaintext)
    if (hasControlChar(decoded)) {
      throw new Error('Invalid folder name payload.')
    }
    return decoded
  }
}

async function sealSecret(
  itemKey: Uint8Array<ArrayBuffer>,
  secret: ItemSecret,
  cipherVersion: number,
  itemType?: string,
  itemId?: string
): Promise<string> {
  const key = await importAesKey(itemKey)
  const payload = utf8Encode(JSON.stringify(secret))
  if (cipherVersion === CURRENT_CIPHER_VERSION) {
    return toBase64(await seal(key, payload, itemAadV3(itemId ?? '', itemType ?? '')))
  }
  if (cipherVersion === V2_CIPHER_VERSION) {
    return toBase64(await seal(key, payload, itemAadV2(itemType ?? '')))
  }
  if (cipherVersion === LEGACY_CIPHER_VERSION) {
    return toBase64(await seal(key, payload))
  }
  throw new Error(`Unsupported item cipher version: ${cipherVersion}`)
}

/** The raw item key of an item the user is a member of. */
function unwrapItemKey(keys: VaultKeys, item: Models.Item): Promise<Uint8Array<ArrayBuffer>> {
  return unwrapWithPrivateKey(keys.privateKey, fromBase64(item.encrypted_item_key))
}

/** Encrypt a new item under a fresh item key, wrapped for its owner. */
export async function encryptNewItem(
  keys: VaultKeys,
  secret: ItemSecret,
  type?: string,
  id?: string
): Promise<{
  id?: string
  encrypted_data: string
  encrypted_item_key: string
  cipher_version: number
}> {
  const cipherVersion = type ? CURRENT_CIPHER_VERSION : LEGACY_CIPHER_VERSION
  const itemId = type ? (id ?? crypto.randomUUID()) : undefined
  const itemKey = randomBytes(AES_KEY_LENGTH)
  const [encryptedData, wrappedKey] = await Promise.all([
    sealSecret(itemKey, secret, cipherVersion, type, itemId),
    wrapForPublicKey(keys.publicKey, itemKey),
  ])
  return {
    ...(itemId ? { id: itemId } : {}),
    encrypted_data: encryptedData,
    encrypted_item_key: toBase64(wrappedKey),
    cipher_version: cipherVersion,
  }
}

/** Re-encrypt an edited item under its existing item key. */
export async function encryptItemUpdate(
  keys: VaultKeys,
  item: Models.Item,
  secret: ItemSecret,
  options?: { cipherVersion?: number; type?: string }
): Promise<string> {
  const cipherVersion = options?.cipherVersion ?? item.cipher_version
  const itemType = options?.type ?? item.type
  return sealSecret(await unwrapItemKey(keys, item), secret, cipherVersion, itemType, item.id)
}

export async function decryptItem(keys: VaultKeys, item: Models.Item): Promise<ItemSecret> {
  const version = item.cipher_version
  if (
    version !== LEGACY_CIPHER_VERSION &&
    version !== V2_CIPHER_VERSION &&
    version !== CURRENT_CIPHER_VERSION
  ) {
    throw new Error(`Unsupported item cipher version: ${version}`)
  }
  const key = await importAesKey(await unwrapItemKey(keys, item))
  const sealed = fromBase64(item.encrypted_data)
  const plaintext =
    version === CURRENT_CIPHER_VERSION
      ? await open(key, sealed, itemAadV3(item.id, item.type))
      : version === V2_CIPHER_VERSION
        ? await open(key, sealed, itemAadV2(item.type))
        : await open(key, sealed)
  return ItemSecretSchema.parse(JSON.parse(utf8Decode(plaintext)))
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

export interface LocalPublicKey {
  user_id: string
  publicKey: CryptoKey
}

function toLocalKeyMap(
  localKeys?: LocalPublicKey | readonly LocalPublicKey[] | ReadonlyMap<string, CryptoKey>
): Map<string, CryptoKey> {
  if (!localKeys) return new Map()
  if (localKeys instanceof Map) return new Map(localKeys)
  if (Array.isArray(localKeys)) {
    return new Map(localKeys.map((entry) => [entry.user_id, entry.publicKey]))
  }
  const single = localKeys as LocalPublicKey
  return new Map([[single.user_id, single.publicKey]])
}

/**
 * Re-encrypt an item under a new item key for the members that are left
 * after someone was removed, who may still hold the old key.
 *
 * Callers may pass the owner's (or any pinned member's) locally verified
 * `CryptoKey` via `localKeys`; when present for a `user_id`, it is used
 * directly instead of importing a server-supplied public key, and any
 * `localKeys` entry not already in `members` is also included.
 */
export async function rotateItemKey(
  item: Models.Item,
  secret: ItemSecret,
  members: Models.PublicKey[],
  localKeys?: LocalPublicKey | readonly LocalPublicKey[] | ReadonlyMap<string, CryptoKey>
): Promise<ItemRotateKeyRequest> {
  const itemKey = randomBytes(AES_KEY_LENGTH)
  const verified = toLocalKeyMap(localKeys)
  const seen = new Set<string>()
  const targets: Array<{ user_id: string; key: Promise<CryptoKey> }> = []

  for (const member of members) {
    if (seen.has(member.user_id)) continue
    seen.add(member.user_id)
    const local = verified.get(member.user_id)
    targets.push({
      user_id: member.user_id,
      key: local ? Promise.resolve(local) : importPublicKey(fromBase64(member.public_key)),
    })
  }
  for (const [user_id, publicKey] of verified) {
    if (seen.has(user_id)) continue
    seen.add(user_id)
    targets.push({ user_id, key: Promise.resolve(publicKey) })
  }

  const memberKeys = await Promise.all(
    targets.map(async ({ user_id, key }) => ({
      user_id,
      encrypted_item_key: toBase64(await wrapForPublicKey(await key, itemKey)),
    }))
  )

  return {
    cipher_version: CURRENT_CIPHER_VERSION,
    encrypted_data: await sealSecret(itemKey, secret, CURRENT_CIPHER_VERSION, item.type, item.id),
    revision: item.revision,
    member_keys: memberKeys,
  }
}
