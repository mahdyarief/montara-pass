import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

// Minimal browser globals so env, token-storage and client-fetch load in bun test.
let cookieJar = ''
let assignedUrl: string | null = null
const mockLocation = {
  origin: 'https://pass.example.com',
  protocol: 'https:',
  pathname: '/vault',
  assign(url: string) {
    assignedUrl = url
  },
}

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    location: mockLocation,
    addEventListener: () => {},
    removeEventListener: () => {},
  },
})

Object.defineProperty(globalThis, 'document', {
  configurable: true,
  value: {
    get cookie() {
      return cookieJar
    },
    set cookie(entry: string) {
      const [pair, ...attrs] = entry.split(';').map((part) => part.trim())
      const [name, value = ''] = pair.split('=')
      const map = new Map(
        cookieJar
          .split(';')
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => {
            const idx = p.indexOf('=')
            return [p.slice(0, idx), p.slice(idx + 1)] as [string, string]
          })
      )
      if (attrs.some((a) => a.toLowerCase().startsWith('max-age=0'))) {
        map.delete(name)
      } else {
        map.set(name, value)
      }
      cookieJar = [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
    },
    addEventListener: () => {},
  },
})

const { request, sessionExpired } = await import('../api/client-fetch')
const { clearAuthTokens, getStoredAccessToken, getStoredRefreshToken, setAuthTokens } =
  await import('./token-storage')
const { FOLDER_QUERY_KEY } = await import('../api/queries/folder')
const { ITEM_QUERY_KEY } = await import('../api/queries/item')
const { startUnlock, useVaultStore } = await import('../stores/vault')

const originalFetch = globalThis.fetch

beforeEach(() => {
  cookieJar = ''
  assignedUrl = null
  mockLocation.pathname = '/vault'
  clearAuthTokens()
  useVaultStore.getState().lock()
  getQueryClient().clear()
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('web-ui 401 handling', () => {
  test('sessionExpired excludes password, totp, passkey, and token routes', () => {
    expect(sessionExpired('/api/v1/auth/email-password/sign-in')).toBe(false)
    expect(sessionExpired('/api/v1/auth/totp/verify')).toBe(false)
    expect(sessionExpired('/api/v1/auth/passkey/second-factor/verify')).toBe(false)
    expect(sessionExpired('/api/v1/auth/token')).toBe(false)
    expect(sessionExpired('/api/v1/auth/token/refresh')).toBe(false)

    expect(sessionExpired('/api/v1/items')).toBe(true)
    expect(sessionExpired('/api/v1/auth/me')).toBe(true)
  })

  test('does not redirect or clear tokens on 401 from /passkey/ or /token', async () => {
    setAuthTokens({ accessToken: 'acc-1', refreshToken: 'ref-1' })
    mockLocation.pathname = '/auth/callback'

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'wrong passkey' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch

    await expect(request('POST', '/api/v1/auth/passkey/second-factor/verify')).rejects.toThrow(
      'wrong passkey'
    )
    expect(assignedUrl).toBeNull()
    expect(getStoredAccessToken()).toBe('acc-1')

    await expect(request('POST', '/api/v1/auth/token')).rejects.toThrow('wrong passkey')
    expect(assignedUrl).toBeNull()
    expect(getStoredAccessToken()).toBe('acc-1')
  })

  test('refreshes expired token once and replays request with updated bearer token', async () => {
    setAuthTokens({ accessToken: 'expired-acc', refreshToken: 'ref-1' })
    const calls: { url: string; auth: string | null; idem: string | null }[] = []

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      calls.push({
        url,
        auth: headers.get('Authorization'),
        idem: headers.get('Idempotency-Key'),
      })

      if (url.endsWith('/api/v1/auth/token/refresh')) {
        return new Response(JSON.stringify({ access_token: 'fresh-acc', refresh_token: 'ref-2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (headers.get('Authorization') === 'Bearer expired-acc') {
        return new Response(JSON.stringify({ message: 'expired' }), { status: 401 })
      }
      return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 })
    }) as unknown as typeof fetch

    const res = await request<{ data: { ok: boolean } }>('POST', '/api/v1/items', { body: {} })
    expect(res.data.ok).toBe(true)
    expect(getStoredAccessToken()).toBe('fresh-acc')
    expect(getStoredRefreshToken()).toBe('ref-2')
    expect(assignedUrl).toBeNull()
    expect(calls).toHaveLength(3)
    expect(calls[0].idem).toBeTruthy()
    expect(calls[2].idem).toBe(calls[0].idem)
  })

  test('clears tokens and redirects to /sign-in when refresh fails with 400', async () => {
    setAuthTokens({ accessToken: 'expired-acc', refreshToken: 'bad-ref' })

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/v1/auth/token/refresh')) {
        return new Response(JSON.stringify({ message: 'invalid refresh token' }), { status: 400 })
      }
      return new Response(JSON.stringify({ message: 'unauthorized' }), { status: 401 })
    }) as unknown as typeof fetch

    await expect(request('GET', '/api/v1/items')).rejects.toThrow('unauthorized')
    expect(getStoredAccessToken()).toBeNull()
    expect(getStoredRefreshToken()).toBeNull()
    expect(assignedUrl).toBe('/sign-in')
  })
})

describe('web-ui vault store', () => {
  const fakeKeys = {
    vaultKey: {} as CryptoKey,
    privateKey: {} as CryptoKey,
    publicKey: {} as CryptoKey,
  }

  test('locking clears keys and removes decrypted item and folder queries', () => {
    const qc = getQueryClient()
    useVaultStore.getState().unlock(fakeKeys)
    expect(useVaultStore.getState().keys).toBe(fakeKeys)

    qc.setQueryData([ITEM_QUERY_KEY, 'all', 'decrypted'], [{ id: '1' }])
    qc.setQueryData([FOLDER_QUERY_KEY, 'list', 'decrypted'], [{ id: 'f1' }])
    qc.setQueryData(['other'], 'kept')

    useVaultStore.getState().lock()

    expect(useVaultStore.getState().keys).toBeNull()
    expect(qc.getQueryData([ITEM_QUERY_KEY, 'all', 'decrypted'])).toBeUndefined()
    expect(qc.getQueryData([FOLDER_QUERY_KEY, 'list', 'decrypted'])).toBeUndefined()
    expect(qc.getQueryData(['other'])).toBe('kept')
  })

  test('startUnlock ignores keys if the vault locked before unlock finished', () => {
    const finish = startUnlock()
    useVaultStore.getState().lock()
    finish(fakeKeys)
    expect(useVaultStore.getState().keys).toBeNull()
  })
})
