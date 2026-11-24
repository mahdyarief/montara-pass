import { itemTileVisual, scannedTotpFields } from '@montara-pass/shared/item'
import { parseScannedOtpauth } from '@montara-pass/shared/totp'
import { describe, expect, it } from 'bun:test'

import { fetchIcon, shouldFetchItemIcon } from './icon'
import { ItemEditFormSchema } from './schemas'

const VALID_TOTP_URI =
  'otpauth://totp/GitHub:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'

const baseForm = {
  type: 'login' as const,
  name: 'Example',
  username: 'alice',
  password: 'secret',
  url: 'https://example.com',
  notes: '',
  totp: '',
  folder_id: '',
  visible: true,
  contact: {
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    company: '',
    address: '',
  },
  card: {
    cardholder: '',
    number: '',
    expiry: '',
    code: '',
  },
}

describe('fetchIcon HTTP miss vs transient/permission failure (#9, #13)', () => {
  it('returns undefined when all requests reject (offline or Firefox MV3 ungranted permission)', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      throw new TypeError('NetworkError when attempting to fetch resource.')
    }) as unknown as typeof fetch
    try {
      expect(await fetchIcon('https://example.com/login')).toBeUndefined()
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('returns undefined on transient 5xx responses or caller abort', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response('upstream error', { status: 503 })) as unknown as typeof fetch
    try {
      expect(await fetchIcon('https://example.com')).toBeUndefined()

      const controller = new AbortController()
      controller.abort()
      expect(await fetchIcon('https://example.com', undefined, controller.signal)).toBeUndefined()
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('returns empty string when HTTP 404 confirms no icon exists', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response('not found', { status: 404 })) as unknown as typeof fetch
    try {
      expect(await fetchIcon('https://example.com/login')).toBe('')
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('returns empty string when HTTP 200 HTML has no linked icon and /favicon.ico 404s', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/favicon.ico')) {
        return new Response('missing', { status: 404 })
      }
      return new Response('<html><head><title>Hi</title></head></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    }) as unknown as typeof fetch
    try {
      expect(await fetchIcon('https://example.com')).toBe('')
    } finally {
      globalThis.fetch = origFetch
    }
  })
})

describe('shouldFetchItemIcon & itemTileVisual bundled-brand guard (#9, #19)', () => {
  it('skips authenticators whose name maps to a bundled brand logo', () => {
    expect(
      shouldFetchItemIcon(
        'authenticator',
        { name: 'GitHub', url: 'https://github.com', totp: VALID_TOTP_URI },
        'owner'
      )
    ).toBe(false)
    expect(
      shouldFetchItemIcon(
        'authenticator',
        { name: 'AWS Production', url: 'https://aws.amazon.com', totp: VALID_TOTP_URI },
        'owner'
      )
    ).toBe(false)
    expect(
      shouldFetchItemIcon(
        'authenticator',
        { name: 'Outlook', url: 'https://outlook.com', totp: VALID_TOTP_URI },
        'owner'
      )
    ).toBe(false)
  })

  it('fetches when authenticator name has no bundled brand icon (matching itemTileVisual precedence)', () => {
    const customAuth = {
      name: 'Work SSO',
      url: 'https://github.com',
      totp: VALID_TOTP_URI,
    }
    expect(shouldFetchItemIcon('authenticator', customAuth, 'owner')).toBe(true)
    expect(itemTileVisual({ type: 'authenticator', secret: customAuth })).toEqual({ kind: 'type' })

    const brandedAuth = {
      name: 'GitHub',
      url: 'https://github.com',
      icon: 'data:image/png;base64,AAA',
      totp: VALID_TOTP_URI,
    }
    expect(itemTileVisual({ type: 'authenticator', secret: brandedAuth }).kind).toBe('brand')
  })

  it('skips non-owners, items with an existing icon, missing hosts, and non-site types', () => {
    expect(
      shouldFetchItemIcon('login', { name: 'Site', url: 'https://example.com' }, 'viewer')
    ).toBe(false)
    expect(
      shouldFetchItemIcon('login', { name: 'Site', url: 'https://example.com', icon: '' }, 'owner')
    ).toBe(false)
    expect(shouldFetchItemIcon('login', { name: 'Site', url: '' }, 'owner')).toBe(false)
    expect(
      shouldFetchItemIcon('secure_note', { name: 'Note', url: 'https://example.com' }, 'owner')
    ).toBe(false)
    expect(
      shouldFetchItemIcon('login', { name: 'Site', url: 'https://example.com' }, 'owner')
    ).toBe(true)
  })
})

describe('parseScannedOtpauth & scannedTotpFields (#19)', () => {
  it('accepts otpauth://totp links and rejects bare keys and non-totp values', () => {
    expect(parseScannedOtpauth(`  ${VALID_TOTP_URI}  `)?.issuer).toBe('GitHub')
    expect(parseScannedOtpauth('JBSWY3DPEHPK3PXP')).toBeNull()
    expect(parseScannedOtpauth('otpauth://hotp/Test?secret=JBSWY3DPEHPK3PXP&counter=1')).toBeNull()
    expect(parseScannedOtpauth('https://example.com')).toBeNull()
    expect(parseScannedOtpauth(null)).toBeNull()
  })

  it('autofills blank fields from scanned TOTP while preserving typed values', () => {
    const totp = parseScannedOtpauth(VALID_TOTP_URI)!
    expect(scannedTotpFields(totp)).toEqual({
      totp: totp.uri,
      name: 'GitHub',
      username: 'alice@example.com',
      url: 'https://github.com',
    })
    expect(
      scannedTotpFields(totp, {
        name: 'Custom Name',
        username: 'bob@example.com',
        url: 'https://enterprise.example.com',
      })
    ).toEqual({
      totp: totp.uri,
    })
  })
})

describe('ItemEditFormSchema type-switching (#1)', () => {
  it('allows saving login even when totp retains partial text after switching away from authenticator', () => {
    const result = ItemEditFormSchema.safeParse({
      ...baseForm,
      type: 'login',
      totp: 'JBSW',
    })
    expect(result.success).toBe(true)
  })

  it('requires valid setup key for authenticator and emits a single error on whitespace', () => {
    const blank = ItemEditFormSchema.safeParse({
      ...baseForm,
      type: 'authenticator',
      totp: '   ',
    })
    expect(blank.success).toBe(false)
    if (!blank.success) {
      expect(blank.error.issues).toHaveLength(1)
      expect(blank.error.issues[0]?.path).toEqual(['totp'])
      expect(blank.error.issues[0]?.message).toBe('The setup key is required.')
    }

    const invalid = ItemEditFormSchema.safeParse({
      ...baseForm,
      type: 'authenticator',
      totp: 'JBSW',
    })
    expect(invalid.success).toBe(false)
    if (!invalid.success) {
      expect(invalid.error.issues[0]?.path).toEqual(['totp'])
    }

    const valid = ItemEditFormSchema.safeParse({
      ...baseForm,
      type: 'authenticator',
      totp: 'JBSWY3DPEHPK3PXP',
    })
    expect(valid.success).toBe(true)
  })
})
