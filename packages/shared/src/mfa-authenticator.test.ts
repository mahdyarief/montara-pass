import { describe, expect, spyOn, test } from 'bun:test'

import type { ItemCreateRequest } from './api/dtos/vault/schema'
import type { Models } from './api/models'

import { ItemEditFormSchema } from './api/dtos/vault/schema'
import { createUserKeys, CURRENT_CIPHER_VERSION, decryptItem } from './crypto/vault'
import { itemSubtitle, itemTileVisual, scannedTotpFields } from './item'
import { clearTotpKeyCache, parseOtpauth, totpCode } from './totp'
import { linkOf } from './url'
import { EXPORT_FORMAT, EXPORT_VERSION, parseExport } from './vault-export'
import { importVault } from './vault-import'

const NOW = '2026-11-24T00:00:00.000Z'

const baseForm = {
  type: 'login' as const,
  name: 'My Login',
  username: 'alice',
  password: 'secret',
  url: '',
  notes: '',
  totp: 'JBSW',
  folder_id: '',
  visible: true,
  contact: {
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    company: '',
    address: '',
    city: '',
    country: '',
  },
  card: { cardholder: '', number: '', expiry: '', code: '' },
}

describe('MFA authenticator shared flows', () => {
  test('ItemEditFormSchema ignores hidden totp when non-authenticator and validates authenticator totp', () => {
    expect(ItemEditFormSchema.safeParse(baseForm).success).toBe(true)

    const blankAuth = ItemEditFormSchema.safeParse({
      ...baseForm,
      type: 'authenticator',
      totp: '   ',
    })
    expect(blankAuth.success).toBe(false)
    if (!blankAuth.success) {
      expect(blankAuth.error.issues).toHaveLength(1)
      expect(blankAuth.error.issues[0].path).toEqual(['totp'])
      expect(blankAuth.error.issues[0].message).toBe('The setup key is required.')
    }

    const badAuth = ItemEditFormSchema.safeParse({
      ...baseForm,
      type: 'authenticator',
      totp: 'JBSW',
    })
    expect(badAuth.success).toBe(false)
    if (!badAuth.success) {
      expect(badAuth.error.issues).toHaveLength(1)
      expect(badAuth.error.issues[0].path).toEqual(['totp'])
      expect(badAuth.error.issues[0].message).toBe(
        'The setup key must be a base32 key or an otpauth://totp/ link.'
      )
    }

    expect(
      ItemEditFormSchema.safeParse({
        ...baseForm,
        type: 'authenticator',
        totp: 'JBSWY3DPEHPK3PXP',
      }).success
    ).toBe(true)
  })

  test('importVault preserves authenticator type, cipher_version 2, and secret.totp', async () => {
    const alice = await createUserKeys('alice-master-password-import')
    const authSecret = {
      name: 'GitHub',
      username: 'alice@example.com',
      totp: 'otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30',
      url: 'https://github.com',
    }
    const parsedExport = parseExport(
      JSON.stringify({
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        folders: ['MFA'],
        items: [{ type: 'authenticator', folder: 'MFA', favorite: false, secret: authSecret }],
      })
    )

    const imported: ItemCreateRequest[] = []
    const count = await importVault(alice.keys, parsedExport, {
      listFolders: async () => [{ id: 'f-mfa', name: 'MFA' }],
      createFolder: async () => ({ id: 'f-new' }),
      importItems: async (items) => {
        imported.push(...items)
      },
    })

    expect(count).toBe(1)
    expect(imported).toHaveLength(1)
    expect(imported[0].type).toBe('authenticator')
    expect(imported[0].cipher_version).toBe(CURRENT_CIPHER_VERSION)
    expect(imported[0].id).toBeTruthy()

    const item: Models.Item = {
      id: imported[0].id!,
      created_at: NOW,
      updated_at: NOW,
      owner_id: 'alice',
      type: imported[0].type,
      cipher_version: imported[0].cipher_version!,
      encrypted_data: imported[0].encrypted_data,
      revision: 1,
      role: 'owner',
      encrypted_item_key: imported[0].encrypted_item_key,
      folder_id: imported[0].folder_id ?? null,
      favorite: Boolean(imported[0].favorite),
    }
    expect(await decryptItem(alice.keys, item)).toEqual(authSecret)
  })

  test('itemSubtitle, linkOf, scannedTotpFields, and itemTileVisual handle edge cases', () => {
    expect(itemSubtitle({ id: 'u1', type: 'login', secret: null } as never)).toBe('')
    expect(itemSubtitle({ id: 'u2', type: 'authenticator', secret: null } as never)).toBe('')
    expect(
      itemSubtitle({ id: 'a1', type: 'authenticator', secret: { name: 'GitHub' } } as never)
    ).toBe('No account')
    expect(
      itemSubtitle({
        id: 'a2',
        type: 'authenticator',
        secret: { name: 'GitHub', username: '   ' },
      } as never)
    ).toBe('No account')
    expect(
      itemSubtitle({
        id: 'a3',
        type: 'authenticator',
        secret: { name: 'GitHub', username: ' alice@example.com ' },
      } as never)
    ).toBe('al••••@example.com')

    expect(linkOf('  https://example.com  ')).toBe('https://example.com/')
    expect(linkOf('example.com/2fa')).toBe('https://example.com/2fa')
    expect(linkOf('//evil.com')).toBeNull()
    expect(linkOf('  //evil.com/path  ')).toBeNull()
    expect(linkOf('javascript:alert(1)')).toBeNull()
    expect(linkOf('   ')).toBeNull()

    const parsed = parseOtpauth(
      'otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'
    )!
    expect(scannedTotpFields(parsed)).toEqual({
      totp: parsed.uri,
      name: 'GitHub',
      username: 'alice@example.com',
      url: 'https://github.com',
    })
    expect(
      scannedTotpFields(parsed, { name: 'Custom', username: '   ', url: 'https://custom.test' })
    ).toEqual({
      totp: parsed.uri,
      username: 'alice@example.com',
    })

    expect(
      itemTileVisual({
        type: 'authenticator',
        secret: { name: 'GitHub', icon: 'data:image/png;base64,AAA' },
      })
    ).toMatchObject({ kind: 'brand' })
    expect(
      itemTileVisual({
        type: 'authenticator',
        secret: { name: 'Acme', icon: 'data:image/png;base64,AAA' },
      })
    ).toEqual({ kind: 'favicon', src: 'data:image/png;base64,AAA' })
    expect(itemTileVisual({ type: 'authenticator', secret: { name: 'Acme' } })).toEqual({
      kind: 'type',
    })
  })

  test('SEC-30: clearTotpKeyCache evicts cached HMAC CryptoKeys', async () => {
    clearTotpKeyCache()
    const parsed = parseOtpauth('JBSWY3DPEHPK3PXP')!
    const importSpy = spyOn(crypto.subtle, 'importKey')
    try {
      const first = await totpCode(parsed, 1_700_000_000_000)
      const second = await totpCode(parsed, 1_700_000_000_000)
      expect(second).toBe(first)
      expect(importSpy).toHaveBeenCalledTimes(1)

      clearTotpKeyCache()
      const third = await totpCode(parsed, 1_700_000_000_000)
      expect(third).toBe(first)
      expect(importSpy).toHaveBeenCalledTimes(2)
    } finally {
      importSpy.mockRestore()
      clearTotpKeyCache()
    }
  })
})
