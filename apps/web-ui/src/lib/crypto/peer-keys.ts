import type { Models } from '@montara-pass/shared/api/models'

import { publicKeyFingerprint } from '@montara-pass/shared/crypto/vault'

const PEER_PIN_PREFIX = 'montara-pass:peer-key-pins:v1:'

export type PeerKeyCheck =
  | { status: 'new'; peer: Models.PublicKey; fingerprint: string }
  | { status: 'matched'; peer: Models.PublicKey; fingerprint: string }
  | {
      status: 'changed'
      peer: Models.PublicKey
      previousFingerprint: string
      fingerprint: string
    }

function pinStorageKey(ownerUserId: string): string {
  return `${PEER_PIN_PREFIX}${ownerUserId}`
}

function readPins(ownerUserId: string): Record<string, string> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage?.getItem(pinStorageKey(ownerUserId))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.length > 0) {
        result[key] = value
      }
    }
    return result
  } catch {
    return {}
  }
}

function writePins(ownerUserId: string, pins: Record<string, string>): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage?.setItem(pinStorageKey(ownerUserId), JSON.stringify(pins))
  } catch {
    // Ignore storage quota or private browsing write failures.
  }
}

/** Return the locally pinned SHA-256 fingerprint for a peer under the current user, if any. */
export function getPinnedPeerFingerprint(ownerUserId: string, peerUserId: string): string | null {
  if (!ownerUserId || !peerUserId) return null
  return readPins(ownerUserId)[peerUserId] ?? null
}

/** Return all locally pinned peer fingerprints for the current user. */
export function getPinnedPeerFingerprints(ownerUserId: string): Record<string, string> {
  if (!ownerUserId) return {}
  return readPins(ownerUserId)
}

/** Persist a TOFU public key fingerprint pin for a peer, scoped to the current user. */
export function pinPeerFingerprint(
  ownerUserId: string,
  peerUserId: string,
  fingerprint: string
): void {
  if (!ownerUserId || !peerUserId || !fingerprint) return
  const pins = readPins(ownerUserId)
  pins[peerUserId] = fingerprint
  writePins(ownerUserId, pins)
}

/**
 * Compute a peer's deterministic public key fingerprint and compare it against
 * any locally pinned fingerprint (TOFU).
 */
export async function verifyPeerPublicKey(
  ownerUserId: string,
  peer: Models.PublicKey
): Promise<PeerKeyCheck> {
  const fingerprint = await publicKeyFingerprint(peer.public_key)
  const previousFingerprint = getPinnedPeerFingerprint(ownerUserId, peer.user_id)
  if (!previousFingerprint) {
    return { status: 'new', peer, fingerprint }
  }
  if (previousFingerprint === fingerprint) {
    return { status: 'matched', peer, fingerprint }
  }
  return { status: 'changed', peer, previousFingerprint, fingerprint }
}

/**
 * Resolve and TOFU-check the remaining non-owner members before key rotation.
 * The owner's own public key is intentionally excluded so callers always pass
 * their locally verified `keys.publicKey` via `rotateItemKey(..., localKeys)`.
 */
export async function verifyRotationPeers(
  ownerUserId: string,
  members: readonly Models.ItemMember[],
  removingUserId: string,
  lookupPublicKey: (email: string) => Promise<Models.PublicKey>
): Promise<PeerKeyCheck[]> {
  const remainingPeers = members.filter(
    (member) => member.user_id !== removingUserId && member.user_id !== ownerUserId
  )
  return Promise.all(
    remainingPeers.map(async (member) => {
      const key = await lookupPublicKey(member.email)
      if (key.user_id !== member.user_id) {
        throw new Error(`The key found for ${member.email} belongs to another user`)
      }
      return verifyPeerPublicKey(ownerUserId, key)
    })
  )
}
