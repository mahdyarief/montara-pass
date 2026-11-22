import { describe, expect, test } from 'bun:test'

import type { Models } from '../api/models'

import { ShareFormSchema } from '../api/dtos/vault/schema'
import { EXPORT_FORMAT, EXPORT_VERSION, parseEnvelope } from '../vault-export'
import { openExport, sealExport, WrongPassphraseError } from './export'
import {
  changeMasterPassword,
  createUserKeys,
  CURRENT_CIPHER_VERSION,
  decryptFolderName,
  decryptItem,
  encryptFolderName,
  encryptItemUpdate,
  encryptNewItem,
  rotateItemKey,
  sealVaultKeyForPasskey,
  unlockVault,
  unlockVaultWithPasskey,
  vaultKeyForPasskey,
  wrapItemKeyFor,
  WrongMasterPasswordError,
  WrongPasskeyError,
} from './vault'

const NOW = '2026-11-21T00:00:00.000Z'

function toUserKeys(
  userId: string,
  req: Awaited<ReturnType<typeof createUserKeys>>['request']
): Models.UserKeys {
  return {
    user_id: userId,
    created_at: NOW,
    updated_at: NOW,
    kdf: 'argon2id',
    ...req,
  }
}

function toItem(
  id: string,
  ownerId: string,
  encrypted: { encrypted_data: string; encrypted_item_key: string; cipher_version?: number },
  revision = 1,
  type = 'login'
): Models.Item {
  return {
    id,
    created_at: NOW,
    updated_at: NOW,
    owner_id: ownerId,
    type,
    cipher_version: encrypted.cipher_version ?? 1,
    encrypted_data: encrypted.encrypted_data,
    revision,
    role: 'owner',
    encrypted_item_key: encrypted.encrypted_item_key,
    folder_id: null,
    favorite: false,
  }
}

describe('vault crypto', () => {
  test('setup, unlock, wrong master password, and changeMasterPassword', async () => {
    const { request, keys: initial } = await createUserKeys('correct-horse-battery-staple')
    const userKeys = toUserKeys('user-1', request)

    const unlocked = await unlockVault('correct-horse-battery-staple', userKeys)
    const folderCipher = await encryptFolderName(initial, 'Work')
    expect(await decryptFolderName(unlocked, folderCipher)).toBe('Work')

    await expect(unlockVault('wrong-master-password', userKeys)).rejects.toBeInstanceOf(
      WrongMasterPasswordError
    )

    const updatedKdf = await changeMasterPassword(
      'correct-horse-battery-staple',
      'new-correct-horse-battery',
      userKeys
    )
    const rotatedUserKeys: Models.UserKeys = { ...userKeys, ...updatedKdf }

    await expect(
      unlockVault('correct-horse-battery-staple', rotatedUserKeys)
    ).rejects.toBeInstanceOf(WrongMasterPasswordError)
    const unlockedNew = await unlockVault('new-correct-horse-battery', rotatedUserKeys)
    expect(await decryptFolderName(unlockedNew, folderCipher)).toBe('Work')
  }, 20_000)

  test('passkey PRF wrapping and unlocking', async () => {
    const { request } = await createUserKeys('master-pass-for-prf-test')
    const userKeys = toUserKeys('user-prf', request)
    const rawVaultKey = await vaultKeyForPasskey('master-pass-for-prf-test', userKeys)

    const prf = new Uint8Array(32).fill(7)
    const wrongPrf = new Uint8Array(32).fill(9)
    const sealed = await sealVaultKeyForPasskey(rawVaultKey, prf)

    const unlocked = await unlockVaultWithPasskey(prf, sealed, userKeys)
    const cipher = await encryptFolderName(unlocked, 'Finance')
    expect(await decryptFolderName(unlocked, cipher)).toBe('Finance')

    await expect(unlockVaultWithPasskey(wrongPrf, sealed, userKeys)).rejects.toBeInstanceOf(
      WrongPasskeyError
    )
  })

  test('item encrypt, edit, share, and key rotation', async () => {
    const alice = await createUserKeys('alice-master-password-123')
    const bob = await createUserKeys('bob-master-password-123')
    const carol = await createUserKeys('carol-master-password-123')

    const secret = {
      name: 'GitHub',
      username: 'alice',
      password: 's3cret!',
      url: 'https://github.com',
    }
    const created = await encryptNewItem(alice.keys, secret)
    const aliceItem = toItem('item-1', 'alice', created, 1)

    expect(await decryptItem(alice.keys, aliceItem)).toEqual(secret)

    // Share with Bob and Carol
    const bobPub: Models.PublicKey = {
      user_id: 'bob',
      email: 'bob@example.com',
      public_key: bob.request.public_key,
    }
    const carolPub: Models.PublicKey = {
      user_id: 'carol',
      email: 'carol@example.com',
      public_key: carol.request.public_key,
    }
    const bobWrappedKey = await wrapItemKeyFor(alice.keys, aliceItem, bobPub)
    const carolWrappedKey = await wrapItemKeyFor(alice.keys, aliceItem, carolPub)

    const bobItem: Models.Item = { ...aliceItem, role: 'editor', encrypted_item_key: bobWrappedKey }
    const carolItem: Models.Item = {
      ...aliceItem,
      role: 'viewer',
      encrypted_item_key: carolWrappedKey,
    }
    expect(await decryptItem(bob.keys, bobItem)).toEqual(secret)
    expect(await decryptItem(carol.keys, carolItem)).toEqual(secret)

    // Bob edits the item
    const updatedSecret = { ...secret, password: 'updated-password' }
    const updatedCipher = await encryptItemUpdate(bob.keys, bobItem, updatedSecret)
    const editedItem: Models.Item = { ...aliceItem, encrypted_data: updatedCipher, revision: 2 }
    expect(await decryptItem(alice.keys, editedItem)).toEqual(updatedSecret)

    // Alice removes Carol and rotates the item key for Alice + Bob only
    const alicePub: Models.PublicKey = {
      user_id: 'alice',
      email: 'alice@example.com',
      public_key: alice.request.public_key,
    }
    const rotated = await rotateItemKey(editedItem, updatedSecret, [alicePub, bobPub])
    expect(rotated.revision).toBe(2)
    expect(rotated.member_keys).toHaveLength(2)

    const aliceRotatedKey = rotated.member_keys.find(
      (m) => m.user_id === 'alice'
    )!.encrypted_item_key
    const bobRotatedKey = rotated.member_keys.find((m) => m.user_id === 'bob')!.encrypted_item_key

    const rotatedForAlice: Models.Item = {
      ...editedItem,
      cipher_version: rotated.cipher_version ?? editedItem.cipher_version,
      encrypted_data: rotated.encrypted_data,
      encrypted_item_key: aliceRotatedKey,
      revision: 3,
    }
    const rotatedForBob: Models.Item = {
      ...bobItem,
      cipher_version: rotated.cipher_version ?? bobItem.cipher_version,
      encrypted_data: rotated.encrypted_data,
      encrypted_item_key: bobRotatedKey,
      revision: 3,
    }
    const staleForCarol: Models.Item = {
      ...carolItem,
      cipher_version: rotated.cipher_version ?? carolItem.cipher_version,
      encrypted_data: rotated.encrypted_data,
      revision: 3,
    }

    expect(rotated.cipher_version).toBe(CURRENT_CIPHER_VERSION)
    expect(await decryptItem(alice.keys, rotatedForAlice)).toEqual(updatedSecret)
    expect(await decryptItem(bob.keys, rotatedForBob)).toEqual(updatedSecret)
    // Carol's old item key can no longer decrypt the rotated item
    await expect(decryptItem(carol.keys, staleForCarol)).rejects.toThrow()
  }, 20_000)
})

describe('export crypto & validation', () => {
  test('sealExport and openExport roundtrip and reject wrong passphrase', async () => {
    const payload = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exported_at: NOW,
      folders: ['Personal'],
      items: [
        {
          type: 'login' as const,
          folder: 'Personal',
          favorite: true,
          secret: { name: 'Bank', username: 'me', password: 'pw' },
        },
      ],
    } as const

    const envelope = await sealExport('export-passphrase-123', payload)
    const parsed = parseEnvelope(JSON.stringify(envelope))
    const opened = await openExport('export-passphrase-123', parsed)
    expect(opened.folders).toEqual(['Personal'])
    expect(opened.items).toHaveLength(1)
    expect(opened.items[0].secret.name).toBe('Bank')

    await expect(openExport('wrong-passphrase', parsed)).rejects.toBeInstanceOf(
      WrongPassphraseError
    )
  })

  test('parseEnvelope rejects unpadded base64 before atob', () => {
    const invalid = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      kdf: { salt: 'abc', memory_kib: 19456, iterations: 2, parallelism: 1 },
      data: 'YWJjZA==',
    })
    expect(() => parseEnvelope(invalid)).toThrow('Must be base64.')
  })

  test('ShareFormSchema lowercases recipient email', () => {
    const parsed = ShareFormSchema.parse({ email: ' Alice@Example.COM ', role: 'viewer' })
    expect(parsed.email).toBe('alice@example.com')
  })
})
