import { describe, expect, test } from 'bun:test'

import type { Models } from '../api/models'

import { cardFieldText, itemSubtitle } from '../item'
import { passwordBits, passwordHealth, passwordStrength } from '../password'
import { maskUsername } from '../username'
import { EXPORT_FORMAT, EXPORT_VERSION, ItemSecretSchema, parseEnvelope } from '../vault-export'
import {
  derivePublicKeyFromPrivateKey,
  generateKeyPair,
  publicKeyFingerprint as asymmetricFingerprint,
} from './asymmetric'
import { fromBase64, randomBytes, toBase64, utf8Encode } from './encoding'
import {
  DEFAULT_KDF_PARAMS,
  deriveMasterKey,
  KDF_MAX_ITERATIONS,
  KDF_MAX_MEMORY_KIB,
  KDF_MAX_PARALLELISM,
  KDF_MAX_SALT_LENGTH,
  KDF_MIN_ITERATIONS,
  KDF_MIN_MEMORY_KIB,
  KDF_MIN_PARALLELISM,
  KDF_MIN_SALT_LENGTH,
} from './kdf'
import { AES_KEY_LENGTH, importAesKey, open, seal } from './symmetric'
import {
  createUserKeys,
  CURRENT_CIPHER_VERSION,
  decryptFolderName,
  decryptItem,
  encryptFolderName,
  encryptItemUpdate,
  encryptNewItem,
  itemIcon,
  LEGACY_CIPHER_VERSION,
  publicKeyFingerprint,
  rotateItemKey,
  sealVaultKeyForPasskey,
  unlockVault,
  unlockVaultMaterial,
  unlockVaultWithPasskey,
  vaultKeyForPasskey,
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

describe('vault security regressions', () => {
  test('SEC-02: derives and verifies own public key on unlock and uses verified local key on rotation', async () => {
    const pair = await generateKeyPair()
    const derived = await derivePublicKeyFromPrivateKey(pair.privateKey)
    expect(toBase64(derived)).toBe(toBase64(pair.publicKey))

    const alice = await createUserKeys('alice-master-password-sec02')
    const attacker = await createUserKeys('attacker-master-password-sec02')
    const bob = await createUserKeys('bob-master-password-sec02')

    const aliceKeys = toUserKeys('alice', alice.request)
    const tamperedKeys: Models.UserKeys = {
      ...aliceKeys,
      public_key: attacker.request.public_key,
    }

    // Tampered server public_key must fail closed on both password and passkey unlock
    await expect(unlockVault('alice-master-password-sec02', tamperedKeys)).rejects.toThrow(
      /public key/i
    )
    await expect(unlockVaultMaterial('alice-master-password-sec02', tamperedKeys)).rejects.toThrow(
      /public key/i
    )
    await expect(
      unlockVault('alice-master-password-sec02', {
        ...aliceKeys,
        public_key: 'not-valid-base64!!!',
      })
    ).rejects.toThrow(/public key/i)

    const rawVaultKey = await vaultKeyForPasskey('alice-master-password-sec02', aliceKeys)
    const prf = new Uint8Array(32).fill(3)
    const sealed = await sealVaultKeyForPasskey(rawVaultKey, prf)
    await expect(unlockVaultWithPasskey(prf, sealed, tamperedKeys)).rejects.toThrow(/public key/i)

    // Legitimate unlock returns the derived SPKI public key
    const material = await unlockVaultMaterial('alice-master-password-sec02', aliceKeys)
    expect(material.publicKey).toBe(alice.request.public_key)

    // rotateItemKey with localKeys overrides any tampered server key for the owner
    // and can also wrap for the owner without fetching the owner from the server at all.
    const secret = { name: 'Bank', username: 'alice', password: 'pw' }
    const created = await encryptNewItem(alice.keys, secret, 'login')
    const item = toItem('item-sec02', 'alice', created, 1, 'login')

    const tamperedAlicePub: Models.PublicKey = {
      user_id: 'alice',
      email: 'alice@example.com',
      public_key: attacker.request.public_key,
    }
    const bobPub: Models.PublicKey = {
      user_id: 'bob',
      email: 'bob@example.com',
      public_key: bob.request.public_key,
    }

    const rotatedOverride = await rotateItemKey(item, secret, [tamperedAlicePub, bobPub], {
      user_id: 'alice',
      publicKey: alice.keys.publicKey,
    })
    expect(rotatedOverride.member_keys).toHaveLength(2)
    const aliceOverrideKey = rotatedOverride.member_keys.find(
      (m) => m.user_id === 'alice'
    )!.encrypted_item_key
    // Alice decrypts with her real key; attacker cannot
    expect(
      await decryptItem(alice.keys, {
        ...item,
        cipher_version: rotatedOverride.cipher_version!,
        encrypted_data: rotatedOverride.encrypted_data,
        encrypted_item_key: aliceOverrideKey,
      })
    ).toEqual(secret)
    await expect(
      decryptItem(attacker.keys, {
        ...item,
        cipher_version: rotatedOverride.cipher_version!,
        encrypted_data: rotatedOverride.encrypted_data,
        encrypted_item_key: aliceOverrideKey,
      })
    ).rejects.toThrow()

    // Owner omitted from `members`, provided solely via `localKeys` Map
    const rotatedLocalOnly = await rotateItemKey(
      item,
      secret,
      [bobPub],
      new Map([['alice', alice.keys.publicKey]])
    )
    expect(rotatedLocalOnly.member_keys).toHaveLength(2)
    const aliceLocalKey = rotatedLocalOnly.member_keys.find(
      (m) => m.user_id === 'alice'
    )!.encrypted_item_key
    expect(
      await decryptItem(alice.keys, {
        ...item,
        cipher_version: rotatedLocalOnly.cipher_version!,
        encrypted_data: rotatedLocalOnly.encrypted_data,
        encrypted_item_key: aliceLocalKey,
      })
    ).toEqual(secret)
  }, 20_000)

  test('SEC-05: decryptItem validates ItemSecretSchema and UI helpers guard non-strings', async () => {
    const alice = await createUserKeys('alice-master-password-sec05')

    const makeCraftedItem = async (payload: unknown): Promise<Models.Item> => {
      const itemKey = randomBytes(AES_KEY_LENGTH)
      const aes = await importAesKey(itemKey)
      const encryptedData = toBase64(
        await seal(aes, utf8Encode(JSON.stringify(payload)), utf8Encode('item:v2:login'))
      )
      const rawWrapped = toBase64(
        new Uint8Array(
          await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, alice.keys.publicKey, itemKey)
        )
      )
      return toItem(
        'crafted',
        'alice',
        { encrypted_data: encryptedData, encrypted_item_key: rawWrapped, cipher_version: 2 },
        1,
        'login'
      )
    }

    // Malformed field types must reject so callers fall back to secret: null
    const badPayloads = [
      { name: { evil: true } },
      { name: '   ' },
      { name: 'Ok', icon: 12345 },
      { name: 'Ok', username: { nested: 'obj' } },
      { name: 'Ok', password: ['array'] },
      { name: 'Ok', visible: 'yes' },
      { name: 'Ok', card: { number: 4111 } },
      null,
      'plain string',
    ]
    for (const payload of badPayloads) {
      const crafted = await makeCraftedItem(payload)
      await expect(decryptItem(alice.keys, crafted)).rejects.toThrow()
    }

    // Unknown extra fields are stripped on valid payloads
    const withExtra = await makeCraftedItem({
      name: 'Clean',
      username: 'alice',
      extraField: { shouldBeDropped: true },
    })
    expect(await decryptItem(alice.keys, withExtra)).toEqual({ name: 'Clean', username: 'alice' })
    expect(ItemSecretSchema.parse({ name: 'Valid', unknown: 1 })).toEqual({ name: 'Valid' })

    // Defensive runtime guards in helpers never throw on non-string values
    expect(itemIcon({ name: 'x', icon: 123 as unknown as string })).toBeNull()
    expect(itemIcon({ name: 'x', icon: { bad: true } as unknown as string })).toBeNull()
    expect(maskUsername(123 as unknown as string)).toBe('')
    expect(maskUsername({} as unknown as string)).toBe('')
    expect(passwordBits(123 as unknown as string)).toBe(0)
    expect(passwordBits(null as unknown as string)).toBe(0)
    expect(passwordStrength([] as unknown as string)).toBe('weak')
    expect(
      passwordHealth([
        {
          id: '1',
          type: 'login',
          secret: { name: 'Bad', password: { nope: 1 } as unknown as string },
        } as never,
      ])
    ).toEqual({ checked: 0, weak: [], reused: [] })
    expect(
      itemSubtitle({
        id: '1',
        type: 'login',
        secret: { name: 'Bad', username: 99 as unknown as string },
      } as never)
    ).toBe('No username')
    expect(
      itemSubtitle({
        id: '2',
        type: 'contact',
        secret: { name: 'Bad', contact: { email: 99 as unknown as string } },
      } as never)
    ).toBe('Contact')
    expect(cardFieldText('number', 12345 as unknown as string, false)).toBe('')
    expect(cardFieldText('number', 12345 as unknown as string, true)).toBe('••••••••••••')
  })

  test('SEC-06: publicKeyFingerprint is deterministic across base64 and bytes and distinguishes keys', async () => {
    const pairA = await generateKeyPair()
    const pairB = await generateKeyPair()

    const fpFromBytes = await publicKeyFingerprint(pairA.publicKey)
    const fpFromB64 = await publicKeyFingerprint(toBase64(pairA.publicKey))
    const fpFromAsymmetric = await asymmetricFingerprint(pairA.publicKey)
    const fpB = await publicKeyFingerprint(pairB.publicKey)

    expect(fpFromBytes).toBe(fpFromB64)
    expect(fpFromBytes).toBe(fpFromAsymmetric)
    // 16 groups of 4 uppercase hex characters = 256-bit SHA-256
    expect(fpFromBytes).toMatch(/^([0-9A-F]{4} ){15}[0-9A-F]{4}$/)
    expect(fpFromBytes).not.toBe(fpB)
    await expect(publicKeyFingerprint('')).rejects.toThrow()
    await expect(publicKeyFingerprint(new Uint8Array(0))).rejects.toThrow()
  })

  test('SEC-15: AES-GCM AAD domain separation, cipher_version validation, and v1/v2 compatibility', async () => {
    // Symmetric seal/open AAD binding
    const aesKey = await importAesKey(randomBytes(AES_KEY_LENGTH))
    const aadA = utf8Encode('domain:a')
    const aadB = utf8Encode('domain:b')
    const sealedWithAad = await seal(aesKey, utf8Encode('hello'), aadA)
    expect(await open(aesKey, sealedWithAad, aadA)).toEqual(utf8Encode('hello'))
    await expect(open(aesKey, sealedWithAad, aadB)).rejects.toThrow()
    await expect(open(aesKey, sealedWithAad)).rejects.toThrow()

    const alice = await createUserKeys('alice-master-password-sec15')
    const aliceUserKeys = toUserKeys('alice', alice.request)

    // New v2 item binds item.type in AAD
    const secret = { name: 'Secret Note', notes: 'classified', visible: false }
    const createdV2 = await encryptNewItem(alice.keys, secret, 'secure_note')
    expect(createdV2.cipher_version).toBe(CURRENT_CIPHER_VERSION)
    const v2Item = toItem('item-v2', 'alice', createdV2, 1, 'secure_note')
    expect(await decryptItem(alice.keys, v2Item)).toEqual(secret)

    // Tampering with item.type or downgrading cipher_version fails GCM auth
    await expect(decryptItem(alice.keys, { ...v2Item, type: 'login' })).rejects.toThrow()
    await expect(
      decryptItem(alice.keys, { ...v2Item, cipher_version: LEGACY_CIPHER_VERSION })
    ).rejects.toThrow()

    // Unknown cipher_version values are always rejected
    for (const badVersion of [0, -1, 3, 99, Number.NaN]) {
      await expect(
        decryptItem(alice.keys, { ...v2Item, cipher_version: badVersion })
      ).rejects.toThrow(/Unsupported item cipher version/)
    }

    // v2 update keeps v2 AAD intact
    const updatedV2Data = await encryptItemUpdate(alice.keys, v2Item, {
      ...secret,
      notes: 'updated',
    })
    expect(await decryptItem(alice.keys, { ...v2Item, encrypted_data: updatedV2Data })).toEqual({
      ...secret,
      notes: 'updated',
    })
    await expect(
      decryptItem(alice.keys, { ...v2Item, type: 'login', encrypted_data: updatedV2Data })
    ).rejects.toThrow()

    // Legacy v1 item (2-arg encryptNewItem) still works and can be upgraded explicitly
    const createdV1 = await encryptNewItem(alice.keys, secret)
    expect(createdV1.cipher_version).toBe(LEGACY_CIPHER_VERSION)
    const v1Item = toItem('item-v1', 'alice', createdV1, 1, 'secure_note')
    expect(await decryptItem(alice.keys, v1Item)).toEqual(secret)
    const updatedV1Data = await encryptItemUpdate(alice.keys, v1Item, {
      ...secret,
      notes: 'still v1',
    })
    expect(await decryptItem(alice.keys, { ...v1Item, encrypted_data: updatedV1Data })).toEqual({
      ...secret,
      notes: 'still v1',
    })
    const upgradedToV2Data = await encryptItemUpdate(
      alice.keys,
      v1Item,
      { ...secret, notes: 'now v2' },
      { cipherVersion: CURRENT_CIPHER_VERSION }
    )
    expect(
      await decryptItem(alice.keys, {
        ...v1Item,
        cipher_version: CURRENT_CIPHER_VERSION,
        encrypted_data: upgradedToV2Data,
      })
    ).toEqual({ ...secret, notes: 'now v2' })

    // Domain separation between encrypted_private_key and folder names:
    // 1. New (v2 AAD) private key cannot decrypt as a folder name
    await expect(
      decryptFolderName(alice.keys, alice.request.encrypted_private_key)
    ).rejects.toThrow()

    // 2. Legacy v1 private key (no AAD) still unlocks the vault, yet CANNOT decrypt as a folder name
    const material = await unlockVaultMaterial('alice-master-password-sec15', aliceUserKeys)
    const legacyEncryptedPrivateKey = toBase64(
      await seal(alice.keys.vaultKey, fromBase64(material.privateKey))
    )
    const legacyUserKeys: Models.UserKeys = {
      ...aliceUserKeys,
      encrypted_private_key: legacyEncryptedPrivateKey,
    }
    const unlockedLegacy = await unlockVault('alice-master-password-sec15', legacyUserKeys)
    expect(unlockedLegacy.publicKey).toBeDefined()
    await expect(decryptFolderName(alice.keys, legacyEncryptedPrivateKey)).rejects.toThrow()

    // 3. Legacy v1 folder name (no AAD) still decrypts cleanly
    const legacyFolderCipher = toBase64(await seal(alice.keys.vaultKey, utf8Encode('Legacy Work')))
    expect(await decryptFolderName(alice.keys, legacyFolderCipher)).toBe('Legacy Work')

    // 4. Folder ciphertext cannot substitute for encrypted_private_key
    const v2FolderCipher = await encryptFolderName(alice.keys, 'Personal')
    expect(await decryptFolderName(alice.keys, v2FolderCipher)).toBe('Personal')
    await expect(
      unlockVault('alice-master-password-sec15', {
        ...aliceUserKeys,
        encrypted_private_key: v2FolderCipher,
      })
    ).rejects.toThrow()
  }, 20_000)

  test('SEC-16: deriveMasterKey and parseEnvelope enforce KDF salt, parameter, and work-factor bounds', async () => {
    const validSalt = randomBytes(KDF_MIN_SALT_LENGTH)

    await expect(
      deriveMasterKey('pw', randomBytes(KDF_MIN_SALT_LENGTH - 1), DEFAULT_KDF_PARAMS)
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', randomBytes(KDF_MAX_SALT_LENGTH + 1), DEFAULT_KDF_PARAMS)
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        ...DEFAULT_KDF_PARAMS,
        memoryKiB: KDF_MIN_MEMORY_KIB - 1,
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        ...DEFAULT_KDF_PARAMS,
        memoryKiB: KDF_MAX_MEMORY_KIB + 1,
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        ...DEFAULT_KDF_PARAMS,
        iterations: KDF_MIN_ITERATIONS - 1,
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        ...DEFAULT_KDF_PARAMS,
        iterations: KDF_MAX_ITERATIONS + 1,
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        ...DEFAULT_KDF_PARAMS,
        parallelism: KDF_MIN_PARALLELISM - 1,
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        ...DEFAULT_KDF_PARAMS,
        parallelism: KDF_MAX_PARALLELISM + 1,
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        ...DEFAULT_KDF_PARAMS,
        memoryKiB: 65536.5,
      })
    ).rejects.toBeInstanceOf(RangeError)
    await expect(
      deriveMasterKey('pw', validSalt, {
        memoryKiB: KDF_MAX_MEMORY_KIB,
        iterations: 11,
        parallelism: 1,
      })
    ).rejects.toBeInstanceOf(RangeError)

    const validSaltB64 = toBase64(randomBytes(16))
    const makeEnvelope = (kdfOverrides: Record<string, unknown>) =>
      JSON.stringify({
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        kdf: {
          salt: validSaltB64,
          memory_kib: 65536,
          iterations: 3,
          parallelism: 1,
          ...kdfOverrides,
        },
        data: 'YWJjZA==',
      })

    expect(
      parseEnvelope(makeEnvelope({ memory_kib: KDF_MAX_MEMORY_KIB, iterations: 10 })).kdf
    ).toEqual({
      salt: validSaltB64,
      memory_kib: KDF_MAX_MEMORY_KIB,
      iterations: 10,
      parallelism: 1,
    })

    expect(() =>
      parseEnvelope(makeEnvelope({ memory_kib: KDF_MAX_MEMORY_KIB, iterations: 11 }))
    ).toThrow(/work factor/i)
    expect(() => parseEnvelope(makeEnvelope({ salt: toBase64(randomBytes(15)) }))).toThrow(/salt/i)
    expect(() => parseEnvelope(makeEnvelope({ salt: toBase64(randomBytes(65)) }))).toThrow(/salt/i)
    expect(() => parseEnvelope(makeEnvelope({ memory_kib: KDF_MAX_MEMORY_KIB + 1 }))).toThrow(
      /memory_kib/
    )
    expect(() => parseEnvelope(makeEnvelope({ iterations: KDF_MAX_ITERATIONS + 1 }))).toThrow(
      /iterations/
    )
    expect(() => parseEnvelope(makeEnvelope({ parallelism: KDF_MAX_PARALLELISM + 1 }))).toThrow(
      /parallelism/
    )
  })

  test('authenticator item:v2:authenticator AAD binding and totp schema check', async () => {
    const alice = await createUserKeys('alice-master-password-mfa')
    const authSecret = {
      name: 'GitHub',
      username: 'alice@example.com',
      totp: 'otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30',
      url: 'https://github.com',
    }
    const created = await encryptNewItem(alice.keys, authSecret, 'authenticator')
    const authItem = toItem('auth-1', 'alice', created, 1, 'authenticator')
    expect(await decryptItem(alice.keys, authItem)).toEqual(authSecret)
    await expect(decryptItem(alice.keys, { ...authItem, type: 'login' })).rejects.toThrow()

    const itemKey = randomBytes(AES_KEY_LENGTH)
    const aes = await importAesKey(itemKey)
    const badData = toBase64(
      await seal(
        aes,
        utf8Encode(JSON.stringify({ name: 'BadAuth', totp: 12345 })),
        utf8Encode('item:v2:authenticator')
      )
    )
    const badWrapped = toBase64(
      new Uint8Array(
        await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, alice.keys.publicKey, itemKey)
      )
    )
    await expect(
      decryptItem(
        alice.keys,
        toItem(
          'bad-auth',
          'alice',
          { encrypted_data: badData, encrypted_item_key: badWrapped, cipher_version: 2 },
          1,
          'authenticator'
        )
      )
    ).rejects.toThrow()
  })
})
