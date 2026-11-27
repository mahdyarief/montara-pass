// Trust-on-first-use (TOFU) peer public key fingerprint pins stored locally in
// chrome.storage.local, scoped by server apiUrl, the current user's JWT `sub`,
// and dual-keyed by `(recipient user_id, normalized email)`. Detects silent
// server-side public key substitution across shares.

import { originOf } from './origin'

export const PEER_PINS_KEY = 'peer_key_pins'
export const PEER_EMAIL_PINS_KEY = 'peer_email_pins'

export interface PeerPin {
  fingerprint: string
  email?: string
  pinnedAt: number
}

export interface PeerEmailPin {
  fingerprint: string
  userId: string
  pinnedAt: number
}

export type PeerPinCheck =
  | { status: 'new'; fingerprint: string }
  | { status: 'match'; fingerprint: string }
  | { status: 'changed'; previousFingerprint: string; fingerprint: string }

type PeerPinStore = Record<string, Record<string, PeerPin>>
type PeerEmailPinStore = Record<string, Record<string, PeerEmailPin>>

export function normalizePeerEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** Verify the server-returned recipient email matches the address the user entered. */
export function verifyRecipientEmail(
  recipient: { email?: string | null },
  submittedEmail: string
): boolean {
  const actual = normalizePeerEmail(recipient.email ?? '')
  const expected = normalizePeerEmail(submittedEmail)
  return actual.length > 0 && actual === expected
}

function scopeKey(ownerSub: string, apiUrl?: string): string {
  const origin = apiUrl ? (originOf(apiUrl) ?? apiUrl.trim()) : ''
  return origin ? `${origin}|${ownerSub}` : ownerSub
}

async function readStores(): Promise<{
  userStore: PeerPinStore
  emailStore: PeerEmailPinStore
}> {
  const stored = await chrome.storage.local.get([PEER_PINS_KEY, PEER_EMAIL_PINS_KEY])
  const rawUser = stored[PEER_PINS_KEY]
  const rawEmail = stored[PEER_EMAIL_PINS_KEY]
  return {
    userStore: typeof rawUser === 'object' && rawUser !== null ? (rawUser as PeerPinStore) : {},
    emailStore:
      typeof rawEmail === 'object' && rawEmail !== null ? (rawEmail as PeerEmailPinStore) : {},
  }
}

/** Read a pinned peer fingerprint for the current user, if one exists. */
export async function getPeerPin(
  ownerSub: string,
  recipientUserId: string,
  apiUrl?: string
): Promise<PeerPin | null> {
  if (!ownerSub || !recipientUserId) return null
  const { userStore } = await readStores()
  const pin = userStore[scopeKey(ownerSub, apiUrl)]?.[recipientUserId]
  return pin && typeof pin.fingerprint === 'string' ? pin : null
}

/**
 * Compare a server-supplied recipient key fingerprint against local TOFU pins
 * dual-keyed on `(user_id, normalized email)` and scoped by `(apiUrl, ownerSub)`.
 */
export async function checkPeerPin(
  ownerSub: string,
  recipientUserId: string,
  fingerprint: string,
  recipientEmail?: string,
  apiUrl?: string
): Promise<PeerPinCheck> {
  if (!ownerSub || !recipientUserId) return { status: 'new', fingerprint }
  const scope = scopeKey(ownerSub, apiUrl)
  const { userStore, emailStore } = await readStores()
  const normEmail = recipientEmail ? normalizePeerEmail(recipientEmail) : ''

  const userPin = userStore[scope]?.[recipientUserId]
  const emailPin = normEmail ? emailStore[scope]?.[normEmail] : undefined

  if (!userPin && !emailPin) return { status: 'new', fingerprint }

  const userConflicts =
    userPin !== undefined &&
    (userPin.fingerprint !== fingerprint ||
      (typeof userPin.email === 'string' &&
        userPin.email.length > 0 &&
        normEmail.length > 0 &&
        userPin.email !== normEmail))
  const emailConflicts =
    emailPin !== undefined &&
    (emailPin.fingerprint !== fingerprint || emailPin.userId !== recipientUserId)

  if (userConflicts || emailConflicts) {
    const previousFingerprint =
      (emailConflicts ? emailPin?.fingerprint : undefined) ??
      userPin?.fingerprint ??
      emailPin?.fingerprint ??
      fingerprint
    return { status: 'changed', previousFingerprint, fingerprint }
  }

  return { status: 'match', fingerprint }
}

/** Persist or update the dual-keyed TOFU pin for `(apiUrl, ownerSub, recipient)`. */
export async function savePeerPin(
  ownerSub: string,
  recipientUserId: string,
  fingerprint: string,
  recipientEmail?: string,
  apiUrl?: string
): Promise<void> {
  if (!ownerSub || !recipientUserId || !fingerprint) return
  const scope = scopeKey(ownerSub, apiUrl)
  const { userStore, emailStore } = await readStores()
  const normEmail = recipientEmail ? normalizePeerEmail(recipientEmail) : ''
  const now = Date.now()

  const nextUserStore: PeerPinStore = {
    ...userStore,
    [scope]: {
      ...userStore[scope],
      [recipientUserId]: {
        fingerprint,
        ...(normEmail ? { email: normEmail } : {}),
        pinnedAt: now,
      },
    },
  }

  const updates: Record<string, unknown> = { [PEER_PINS_KEY]: nextUserStore }
  if (normEmail) {
    updates[PEER_EMAIL_PINS_KEY] = {
      ...emailStore,
      [scope]: {
        ...emailStore[scope],
        [normEmail]: { fingerprint, userId: recipientUserId, pinnedAt: now },
      },
    }
  }
  await chrome.storage.local.set(updates)
}
