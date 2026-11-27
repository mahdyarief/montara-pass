import { describe, expect, test } from 'bun:test'

import type { Models } from '../api/models'

import { passwordBits, passwordStrength } from '../password'
import { randomBytes, toBase64, utf8Encode } from './encoding'
import { AES_KEY_LENGTH, importAesKey, seal } from './symmetric'
import { createUserKeys, decryptItem, encryptNewItem } from './vault'

const NOW = '2026-11-21T00:00:00.000Z'

function toItem(
  id: string,
  ownerId: string,
  encrypted: { encrypted_data: string; encrypted_item_key: string; cipher_version: number },
  keyVersion = 1,
  type: Models.ItemType = 'login'
): Models.Item {
  return {
    id,
    owner_id: ownerId,
    folder_id: null,
    type,
    favorite: false,
    encrypted_data: encrypted.encrypted_data,
    cipher_version: encrypted.cipher_version,
    key_version: keyVersion,
    encrypted_item_key: encrypted.encrypted_item_key,
    role: 'owner',
    created_at: NOW,
    updated_at: NOW,
  }
}

describe('Shared security hardening (SEC-25, SEC-37)', () => {
  test('SEC-25: passwordBits handles 65k repetitive inputs in bounded time', () => {
    const start = performance.now()
    expect(passwordStrength('ac'.repeat(32_500))).toBe('weak')
    expect(passwordBits('ac'.repeat(32_500))).toBeLessThan(20)
    expect(passwordStrength('Ab1!'.repeat(16_000))).toBe('weak')
    expect(passwordBits('a'.repeat(65_000))).toBeLessThan(10)
    expect(performance.now() - start).toBeLessThan(100)
  })

  test('SEC-37: authenticator item:v3:id:authenticator AAD binding and totp schema check', async () => {
    const alice = await createUserKeys('alice-master-password-mfa')
    const authSecret = {
      name: 'GitHub',
      username: 'alice@example.com',
      totp: 'otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30',
      url: 'https://github.com',
    }
    const created = await encryptNewItem(alice.keys, authSecret, 'authenticator', 'auth-1')
    const authItem = toItem(created.id!, 'alice', created, 1, 'authenticator')
    expect(await decryptItem(alice.keys, authItem)).toEqual(authSecret)
    await expect(decryptItem(alice.keys, { ...authItem, id: 'auth-2' })).rejects.toThrow()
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
