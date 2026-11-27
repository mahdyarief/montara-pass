import type { Models } from '@montara-pass/shared/api/models'

import { publicKeyFingerprint } from '@montara-pass/shared/crypto/vault'

const PEER_PIN_PREFIX = 'montara-pass:peer-key-pins:v1:'
const PEER_EMAIL_PIN_PREFIX = 'montara-pass:peer-email-pins:v1:'

export type PeerKeyCheck =
  | { status: 'new'; peer: Models.PublicKey; fingerprint: string }
  | { status: 'matched'; peer: Models.PublicKey; fingerprint: string }
  | {
      status: 'changed'
      peer: Models.PublicKey
      previousFingerprint: string
      fingerprint: string
    }

interface UserPinEntry {
  fingerprint: string
  email?: string
}

interface EmailPinEntry {
  fingerprint: string
  userId: string
}

export function normalizePeerEmail(email: string): string {
  return email.trim().toLowerCase()
}

function pinStorageKey(ownerUserId: string): string {
  return `${PEER_PIN_PREFIX}${ownerUserId}`
}

function emailPinStorageKey(ownerUserId: string): string {
  return `${PEER_EMAIL_PIN_PREFIX}${ownerUserId}`
}

function readUserPins(ownerUserId: string): Record<string, UserPinEntry> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage?.getItem(pinStorageKey(ownerUserId))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, UserPinEntry> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.length > 0) {
        result[key] = { fingerprint: value }
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entry = value as { fingerprint?: unknown; email?: unknown }
        if (typeof entry.fingerprint === 'string' && entry.fingerprint.length > 0) {
          result[key] = {
            fingerprint: entry.fingerprint,
            ...(typeof entry.email === 'string' && entry.email.trim()
              ? { email: normalizePeerEmail(entry.email) }
              : {}),
          }
        }
      }
    }
    return result
  } catch {
    return {}
  }
}

function readEmailPins(ownerUserId: string): Record<string, EmailPinEntry> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage?.getItem(emailPinStorageKey(ownerUserId))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, EmailPinEntry> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entry = value as { fingerprint?: unknown; userId?: unknown }
        if (
          typeof entry.fingerprint === 'string' &&
          entry.fingerprint.length > 0 &&
          typeof entry.userId === 'string' &&
          entry.userId.length > 0
        ) {
          result[normalizePeerEmail(key)] = {
            fingerprint: entry.fingerprint,
            userId: entry.userId,
          }
        }
      }
    }
    return result
  } catch {
    return {}
  }
}

function writePins(
  ownerUserId: string,
  userPins: Record<string, UserPinEntry>,
  emailPins: Record<string, EmailPinEntry>
): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage?.setItem(pinStorageKey(ownerUserId), JSON.stringify(userPins))
    window.localStorage?.setItem(emailPinStorageKey(ownerUserId), JSON.stringify(emailPins))
  } catch {
    // Ignore storage quota or private browsing write failures.
  }
}

/**
 * Return the locally pinned SHA-256 fingerprint for a peer under the current
 * user, if any. When `peerEmail` is supplied, both the `user_id` and email
 * bindings must agree so a substituted peer identity cannot forge a badge.
 */
export function getPinnedPeerFingerprint(
  ownerUserId: string,
  peerUserId: string,
  peerEmail?: string
): string | null {
  if (!ownerUserId || !peerUserId) return null
  const userPin = readUserPins(ownerUserId)[peerUserId]
  if (!userPin) return null
  if (peerEmail !== undefined) {
    const normEmail = normalizePeerEmail(peerEmail)
    if (!normEmail) return null
    if (userPin.email && userPin.email !== normEmail) return null
    const emailPin = readEmailPins(ownerUserId)[normEmail]
    if (
      emailPin &&
      (emailPin.userId !== peerUserId || emailPin.fingerprint !== userPin.fingerprint)
    ) {
      return null
    }
  }
  return userPin.fingerprint
}

/** Return all locally pinned peer fingerprints keyed by `user_id` for the current user. */
export function getPinnedPeerFingerprints(ownerUserId: string): Record<string, string> {
  if (!ownerUserId) return {}
  const userPins = readUserPins(ownerUserId)
  const result: Record<string, string> = {}
  for (const [userId, entry] of Object.entries(userPins)) {
    result[userId] = entry.fingerprint
  }
  return result
}

/**
 * Persist a TOFU public key fingerprint pin for a peer, dual-keyed on both
 * `user_id` and normalized `email` under the current user.
 */
export function pinPeerFingerprint(
  ownerUserId: string,
  peerUserId: string,
  fingerprint: string,
  peerEmail?: string
): void {
  if (!ownerUserId || !peerUserId || !fingerprint) return
  const userPins = readUserPins(ownerUserId)
  const emailPins = readEmailPins(ownerUserId)
  const normEmail = peerEmail ? normalizePeerEmail(peerEmail) : undefined

  userPins[peerUserId] = normEmail ? { fingerprint, email: normEmail } : { fingerprint }
  if (normEmail) {
    emailPins[normEmail] = { fingerprint, userId: peerUserId }
  }
  writePins(ownerUserId, userPins, emailPins)
}

/**
 * Compute a peer's deterministic public key fingerprint and compare it against
 * locally pinned `(user_id, normalized email)` bindings (TOFU).
 *
 * When `expectedEmail` is provided, rejects any server response whose
 * `peer.email` does not match (case-insensitively).
 */
export async function verifyPeerPublicKey(
  ownerUserId: string,
  peer: Models.PublicKey,
  expectedEmail?: string
): Promise<PeerKeyCheck> {
  const peerEmail = normalizePeerEmail(peer.email ?? '')
  if (expectedEmail !== undefined) {
    const expected = normalizePeerEmail(expectedEmail)
    if (!peerEmail || peerEmail !== expected) {
      throw new Error(`The key returned by the server does not match ${expectedEmail}.`)
    }
  }

  const fingerprint = await publicKeyFingerprint(peer.public_key)
  const userPin = readUserPins(ownerUserId)[peer.user_id]
  const emailPin = peerEmail ? readEmailPins(ownerUserId)[peerEmail] : undefined

  if (!userPin && !emailPin) {
    return { status: 'new', peer, fingerprint }
  }

  // Any conflict in either the user_id pin or email pin (substituted key,
  // fresh user_id for a pinned email, or another pinned peer's user_id under
  // a different email) is treated as a key change requiring confirmation.
  const userConflicts =
    userPin !== undefined &&
    (userPin.fingerprint !== fingerprint ||
      (userPin.email !== undefined && peerEmail !== '' && userPin.email !== peerEmail))
  const emailConflicts =
    emailPin !== undefined &&
    (emailPin.fingerprint !== fingerprint || emailPin.userId !== peer.user_id)

  if (userConflicts || emailConflicts) {
    const previousFingerprint =
      (emailConflicts ? emailPin?.fingerprint : undefined) ??
      userPin?.fingerprint ??
      emailPin?.fingerprint ??
      fingerprint
    return { status: 'changed', peer, previousFingerprint, fingerprint }
  }

  return { status: 'matched', peer, fingerprint }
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
      return verifyPeerPublicKey(ownerUserId, key, member.email)
    })
  )
}
