// RSA-OAEP key pairs. The public key wraps item keys for a user (their own
// items and items shared with them); only that user's private key unwraps
// them.

import { fromBase64 } from './encoding'

const ALGORITHM = {
  name: 'RSA-OAEP',
  modulusLength: 3072,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
} as const

const IMPORT_PARAMS = { name: 'RSA-OAEP', hash: 'SHA-256' } as const

export interface ExportedKeyPair {
  /** SPKI. */
  publicKey: Uint8Array<ArrayBuffer>
  /** PKCS#8; encrypt it before it goes anywhere. */
  privateKey: Uint8Array<ArrayBuffer>
}

export async function generateKeyPair(): Promise<ExportedKeyPair> {
  const pair = await crypto.subtle.generateKey(ALGORITHM, true, ['encrypt', 'decrypt'])
  const [publicKey, privateKey] = await Promise.all([
    crypto.subtle.exportKey('spki', pair.publicKey),
    crypto.subtle.exportKey('pkcs8', pair.privateKey),
  ])
  return { publicKey: new Uint8Array(publicKey), privateKey: new Uint8Array(privateKey) }
}

/**
 * Import someone's public key. It comes from the server, so a key shorter
 * than the ones made here is refused: an item key wrapped with it would be
 * only as safe as that key.
 */
export async function importPublicKey(spki: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const key = await crypto.subtle.importKey('spki', spki, IMPORT_PARAMS, false, ['encrypt'])
  if ((key.algorithm as RsaHashedKeyAlgorithm).modulusLength < ALGORITHM.modulusLength) {
    throw new Error('This public key is too short to be trusted.')
  }
  return key
}

/** The imported private key cannot be exported again from this page. */
export function importPrivateKey(pkcs8: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', pkcs8, IMPORT_PARAMS, false, ['decrypt'])
}

export async function wrapForPublicKey(
  publicKey: CryptoKey,
  secret: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.encrypt(IMPORT_PARAMS, publicKey, secret))
}

export async function unwrapWithPrivateKey(
  privateKey: CryptoKey,
  wrapped: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.decrypt(IMPORT_PARAMS, privateKey, wrapped))
}

/**
 * Derive the SPKI public key that corresponds to a PKCS#8 RSA-OAEP private key.
 * Used on vault unlock to verify the server-supplied public key matches the
 * authenticated private key rather than trusting it verbatim.
 */
export async function derivePublicKeyFromPrivateKey(
  pkcs8: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, IMPORT_PARAMS, true, ['decrypt'])
  if ((privateKey.algorithm as RsaHashedKeyAlgorithm).modulusLength < ALGORITHM.modulusLength) {
    throw new Error('This private key is too short to be trusted.')
  }

  const jwk = await crypto.subtle.exportKey('jwk', privateKey)
  if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) {
    throw new Error('Invalid RSA private key.')
  }

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, ext: true },
    IMPORT_PARAMS,
    true,
    ['encrypt']
  )
  return new Uint8Array(await crypto.subtle.exportKey('spki', publicKey))
}

/**
 * Deterministic SHA-256 fingerprint of an SPKI public key, formatted as 16
 * uppercase 4-character hex groups for out-of-band verification and TOFU
 * pinning (e.g. `A1B2 C3D4 ...`).
 */
export async function publicKeyFingerprint(
  spki: string | Uint8Array<ArrayBuffer>
): Promise<string> {
  const bytes = typeof spki === 'string' ? fromBase64(spki) : spki
  if (bytes.byteLength === 0) {
    throw new Error('Public key cannot be empty.')
  }

  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
  return hex.match(/.{1,4}/g)!.join(' ')
}
