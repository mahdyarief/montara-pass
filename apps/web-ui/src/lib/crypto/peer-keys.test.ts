import type { Models } from '@montara-pass/shared/api/models'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        origin: 'https://pass.example.com',
        protocol: 'https:',
        pathname: '/vault',
        assign() {},
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  })
}
if (typeof globalThis.document === 'undefined') {
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      cookie: '',
      head: { appendChild: () => {} },
      createElement: () => ({ appendChild: () => {} }),
      createTextNode: () => ({}),
      getElementsByTagName: () => [{ appendChild: () => {} }],
      addEventListener: () => {},
    },
  })
}

const {
  createUserKeys,
  CURRENT_CIPHER_VERSION,
  decryptItem,
  encryptItemUpdate,
  encryptNewItem,
  publicKeyFingerprint,
  rotateItemKey,
} = await import('@montara-pass/shared/crypto/vault')
const { getPinnedPeerFingerprint, pinPeerFingerprint, verifyPeerPublicKey, verifyRotationPeers } =
  await import('./peer-keys')

let prevWindowDescriptor: PropertyDescriptor | undefined
let storage = new Map<string, string>()

beforeEach(() => {
  prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  storage = new Map()
  const prevWindow = (globalThis as { window?: Record<string, unknown> }).window ?? {}
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      ...prevWindow,
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value)
        },
        removeItem: (key: string) => {
          storage.delete(key)
        },
        clear: () => {
          storage.clear()
        },
      },
    },
  })
})

afterEach(() => {
  if (prevWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', prevWindowDescriptor)
  }
})

describe('peer public key TOFU pinning and local owner key rotation (SEC-02, SEC-06, SEC-15)', () => {
  test('TOFU pins are scoped per owner, detect key changes, and expose fingerprints', async () => {
    const peerA1 = await createUserKeys('peer-a-master-password-1')
    const peerA2 = await createUserKeys('peer-a-master-password-2')

    const pub1: Models.PublicKey = {
      user_id: 'peer-1',
      email: 'peer@example.com',
      public_key: peerA1.request.public_key,
    }
    const pub2: Models.PublicKey = {
      user_id: 'peer-1',
      email: 'peer@example.com',
      public_key: peerA2.request.public_key,
    }

    const expectedFp1 = await publicKeyFingerprint(pub1.public_key)
    const expectedFp2 = await publicKeyFingerprint(pub2.public_key)
    expect(expectedFp1).not.toBe(expectedFp2)

    const first = await verifyPeerPublicKey('owner-1', pub1)
    expect(first.status).toBe('new')
    expect(first.fingerprint).toBe(expectedFp1)

    pinPeerFingerprint('owner-1', pub1.user_id, first.fingerprint, pub1.email)
    expect(getPinnedPeerFingerprint('owner-1', pub1.user_id, pub1.email)).toBe(expectedFp1)
    // Scoped per current user: owner-2 has no pin for peer-1 yet.
    expect(getPinnedPeerFingerprint('owner-2', pub1.user_id, pub1.email)).toBeNull()

    const matched = await verifyPeerPublicKey('owner-1', pub1, pub1.email)
    expect(matched.status).toBe('matched')
    expect(matched.fingerprint).toBe(expectedFp1)

    const changed = await verifyPeerPublicKey('owner-1', pub2, pub2.email)
    expect(changed.status).toBe('changed')
    if (changed.status === 'changed') {
      expect(changed.previousFingerprint).toBe(expectedFp1)
      expect(changed.fingerprint).toBe(expectedFp2)
    }

    // SEC-26: fresh user_id + substituted key for already-pinned email triggers 'changed'.
    const freshIdForPinnedEmail = await verifyPeerPublicKey(
      'owner-1',
      { user_id: 'attacker-fresh-id', email: 'Peer@Example.com', public_key: pub2.public_key },
      'peer@example.com'
    )
    expect(freshIdForPinnedEmail.status).toBe('changed')
    if (freshIdForPinnedEmail.status === 'changed') {
      expect(freshIdForPinnedEmail.previousFingerprint).toBe(expectedFp1)
    }

    // SEC-26: another pinned peer's user_id + key returned for a different email triggers 'changed'
    // and cannot forge a pinned badge.
    const swappedPeerForVictim = await verifyPeerPublicKey(
      'owner-1',
      { user_id: pub1.user_id, email: 'victim@example.com', public_key: pub1.public_key },
      'victim@example.com'
    )
    expect(swappedPeerForVictim.status).toBe('changed')
    expect(getPinnedPeerFingerprint('owner-1', pub1.user_id, 'victim@example.com')).toBeNull()

    // SEC-26: mismatched recipient.email vs submitted email is rejected.
    await expect(
      verifyPeerPublicKey(
        'owner-1',
        { user_id: pub1.user_id, email: 'other@example.com', public_key: pub1.public_key },
        'victim@example.com'
      )
    ).rejects.toThrow(/does not match/i)
  })

  test('verifyRotationPeers excludes owner self-lookup and flags changed or unpinned remaining peers', async () => {
    const peerOld = await createUserKeys('peer-old-master-password')
    const peerNew = await createUserKeys('peer-new-master-password')
    const unpinned = await createUserKeys('unpinned-master-password')
    const oldFp = await publicKeyFingerprint(peerOld.request.public_key)
    pinPeerFingerprint('owner-1', 'peer-keep', oldFp, 'keep@example.com')

    const members: Models.ItemMember[] = [
      { user_id: 'owner-1', email: 'owner@example.com', name: 'Owner', role: 'owner' },
      { user_id: 'peer-remove', email: 'gone@example.com', name: 'Gone', role: 'viewer' },
      { user_id: 'peer-keep', email: 'keep@example.com', name: 'Keep', role: 'editor' },
      { user_id: 'peer-unpinned', email: 'unpinned@example.com', name: 'Unpinned', role: 'viewer' },
    ]
    const lookedUp: string[] = []

    const checks = await verifyRotationPeers('owner-1', members, 'peer-remove', async (email) => {
      lookedUp.push(email)
      if (email === 'unpinned@example.com') {
        return {
          user_id: 'peer-unpinned',
          email,
          public_key: unpinned.request.public_key,
        }
      }
      return {
        user_id: 'peer-keep',
        email,
        public_key: peerNew.request.public_key,
      }
    })

    // Never fetches the owner's own key or the removed member's key from the server.
    expect(lookedUp).toEqual(['keep@example.com', 'unpinned@example.com'])
    expect(checks).toHaveLength(2)
    expect(checks[0].status).toBe('changed')
    expect(checks[1].status).toBe('new')
  })

  test('rotateItemKey uses owner localKeys and emits cipher_version 3; create/update use v3 id+type AAD', async () => {
    const owner = await createUserKeys('owner-master-password-123')
    const peer = await createUserKeys('peer-master-password-123')
    const attacker = await createUserKeys('attacker-master-password')

    const secret = { name: 'GitHub', username: 'alice', password: 'secret-value' }
    const created = await encryptNewItem(
      owner.keys,
      secret,
      'login',
      '11111111-1111-4111-8111-111111111111'
    )
    expect(created.cipher_version).toBe(CURRENT_CIPHER_VERSION)

    const item: Models.Item = {
      id: created.id!,
      type: 'login',
      cipher_version: created.cipher_version,
      encrypted_data: created.encrypted_data,
      encrypted_item_key: created.encrypted_item_key,
      folder_id: null,
      favorite: false,
      role: 'owner',
      revision: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    expect(await decryptItem(owner.keys, item)).toEqual(secret)
    // Tampering item.type or item.id must fail v3 AAD authentication.
    await expect(decryptItem(owner.keys, { ...item, type: 'secure_note' })).rejects.toThrow()
    await expect(
      decryptItem(owner.keys, { ...item, id: '22222222-2222-4222-8222-222222222222' })
    ).rejects.toThrow()

    const updatedCiphertext = await encryptItemUpdate(
      owner.keys,
      item,
      { ...secret, name: 'GitHub Updated' },
      { cipherVersion: CURRENT_CIPHER_VERSION, type: item.type }
    )
    const updatedItem = {
      ...item,
      encrypted_data: updatedCiphertext,
      cipher_version: CURRENT_CIPHER_VERSION,
    }
    expect((await decryptItem(owner.keys, updatedItem)).name).toBe('GitHub Updated')

    // Even if server members omit owner or try substituting owner's public key,
    // passing localKeys ensures the owner's wrapped key uses owner.keys.publicKey.
    const rotated = await rotateItemKey(
      updatedItem,
      { ...secret, name: 'GitHub Rotated' },
      [
        { user_id: 'owner-1', email: 'owner@example.com', public_key: attacker.request.public_key },
        { user_id: 'peer-1', email: 'peer@example.com', public_key: peer.request.public_key },
      ],
      { user_id: 'owner-1', publicKey: owner.keys.publicKey }
    )

    expect(rotated.cipher_version).toBe(CURRENT_CIPHER_VERSION)
    const ownerEntry = rotated.member_keys.find((m) => m.user_id === 'owner-1')!
    const peerEntry = rotated.member_keys.find((m) => m.user_id === 'peer-1')!

    const rotatedForOwner: Models.Item = {
      ...updatedItem,
      cipher_version: rotated.cipher_version!,
      encrypted_data: rotated.encrypted_data,
      encrypted_item_key: ownerEntry.encrypted_item_key,
    }
    const rotatedForPeer: Models.Item = {
      ...rotatedForOwner,
      encrypted_item_key: peerEntry.encrypted_item_key,
    }

    expect((await decryptItem(owner.keys, rotatedForOwner)).name).toBe('GitHub Rotated')
    expect((await decryptItem(peer.keys, rotatedForPeer)).name).toBe('GitHub Rotated')
    // Attacker's substituted server key cannot decrypt the owner's rotated entry.
    await expect(decryptItem(attacker.keys, rotatedForOwner)).rejects.toThrow()
  })
})
