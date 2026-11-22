// Trust-on-first-use (TOFU) peer public key fingerprint pins stored locally in
// chrome.storage.local, scoped by the current user's JWT `sub` and recipient
// `user_id`. Detects silent server-side public key substitution across shares.

export const PEER_PINS_KEY = 'peer_key_pins'

export interface PeerPin {
  fingerprint: string
  pinnedAt: number
}

export type PeerPinCheck =
  | { status: 'new'; fingerprint: string }
  | { status: 'match'; fingerprint: string }
  | { status: 'changed'; previousFingerprint: string; fingerprint: string }

type PeerPinStore = Record<string, Record<string, PeerPin>>

async function readStore(): Promise<PeerPinStore> {
  const stored = await chrome.storage.local.get(PEER_PINS_KEY)
  const raw = stored[PEER_PINS_KEY]
  if (typeof raw !== 'object' || raw === null) return {}
  return raw as PeerPinStore
}

/** Read a pinned peer fingerprint for the current user, if one exists. */
export async function getPeerPin(
  ownerSub: string,
  recipientUserId: string
): Promise<PeerPin | null> {
  if (!ownerSub || !recipientUserId) return null
  const store = await readStore()
  const pin = store[ownerSub]?.[recipientUserId]
  return pin && typeof pin.fingerprint === 'string' ? pin : null
}

/**
 * Compare a server-supplied recipient key fingerprint against the local TOFU
 * pin for `(ownerSub, recipientUserId)`.
 */
export async function checkPeerPin(
  ownerSub: string,
  recipientUserId: string,
  fingerprint: string
): Promise<PeerPinCheck> {
  const existing = await getPeerPin(ownerSub, recipientUserId)
  if (!existing) return { status: 'new', fingerprint }
  if (existing.fingerprint === fingerprint) return { status: 'match', fingerprint }
  return { status: 'changed', previousFingerprint: existing.fingerprint, fingerprint }
}

/** Persist or update the pinned fingerprint for `(ownerSub, recipientUserId)`. */
export async function savePeerPin(
  ownerSub: string,
  recipientUserId: string,
  fingerprint: string
): Promise<void> {
  if (!ownerSub || !recipientUserId || !fingerprint) return
  const store = await readStore()
  const next: PeerPinStore = {
    ...store,
    [ownerSub]: {
      ...store[ownerSub],
      [recipientUserId]: { fingerprint, pinnedAt: Date.now() },
    },
  }
  await chrome.storage.local.set({ [PEER_PINS_KEY]: next })
}
