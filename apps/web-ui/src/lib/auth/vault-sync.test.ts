import type { VaultKeys } from '@montara-pass/shared/crypto/vault'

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

const { getQueryClient } = await import('@montara-pass/shared/react/query-client')
const { request } = await import('../api/client-fetch')
const { itemServices } = await import('../api/services/item')
const { folderServices } = await import('../api/services/folder')
const { resetPassword, signOut, storeSignIn } = await import('./email-auth')
const { clearAuthTokens, getJwtSubject, getStoredSessionSubject, setAuthTokens } =
  await import('./token-storage')
const {
  assertVaultWriteSession,
  handleIncomingSyncEvent,
  lockVaultLocally,
  startUnlock,
  useVaultStore,
  VAULT_SYNC_STORAGE_KEY,
  verifyVaultSession,
} = await import('../stores/vault')

function makeJwt(sub: string): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  const payload = btoa(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 900 }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `${header}.${payload}.sig`
}

const originalFetch = globalThis.fetch
let prevWindowDescriptor: PropertyDescriptor | undefined
let prevDocumentDescriptor: PropertyDescriptor | undefined
let prevLocalStorageDescriptor: PropertyDescriptor | undefined
let cookieJar = ''
let assignedUrl: string | null = null
const storageWrites: Array<{ key: string; value: string }> = []

const fakeKeys: VaultKeys = {
  vaultKey: {} as CryptoKey,
  privateKey: {} as CryptoKey,
  publicKey: {} as CryptoKey,
}

beforeEach(() => {
  prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  prevLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  cookieJar = ''
  assignedUrl = null
  storageWrites.length = 0

  const mockLocalStorage = {
    getItem: () => null,
    setItem: (key: string, value: string) => {
      storageWrites.push({ key, value })
    },
    removeItem: () => {},
  }

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockLocalStorage,
  })

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        origin: 'https://pass.example.com',
        protocol: 'https:',
        pathname: '/vault',
        assign(url: string) {
          assignedUrl = url
        },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage: mockLocalStorage,
    },
  })

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      visibilityState: 'visible',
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

  clearAuthTokens()
  lockVaultLocally({ clearAllQueries: true })
})

afterEach(() => {
  globalThis.fetch = originalFetch
  lockVaultLocally({ clearAllQueries: true })
  if (prevWindowDescriptor) Object.defineProperty(globalThis, 'window', prevWindowDescriptor)
  if (prevDocumentDescriptor) Object.defineProperty(globalThis, 'document', prevDocumentDescriptor)
  if (prevLocalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDescriptor)
  }
})

describe('vault subject binding and cross-tab sync (SEC-07)', () => {
  test('extracts JWT sub and binds unlocked VaultStore state to it', () => {
    const tokenA = makeJwt('user-a')
    expect(getJwtSubject(tokenA)).toBe('user-a')
    expect(getJwtSubject('not-a-jwt')).toBeNull()

    setAuthTokens({ accessToken: tokenA, refreshToken: 'ref-a' })
    expect(getStoredSessionSubject()).toBe('user-a')

    useVaultStore.getState().unlock(fakeKeys)
    expect(useVaultStore.getState().subject).toBe('user-a')
    expect(verifyVaultSession()).toBe(true)
  })

  test('verifyVaultSession and assertVaultWriteSession lock vault, clear cache, and block writes on sub mismatch or sign-out', () => {
    const qc = getQueryClient()
    setAuthTokens({ accessToken: makeJwt('user-a'), refreshToken: 'ref-a' })
    useVaultStore.getState().unlock(fakeKeys)
    qc.setQueryData(['profile'], { user: { id: 'user-a' } })

    // Simulate another tab overwriting cookies with User B's JWT.
    setAuthTokens({ accessToken: makeJwt('user-b'), refreshToken: 'ref-b' })

    let fetched = false
    globalThis.fetch = (async () => {
      fetched = true
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch

    expect(() =>
      itemServices.store({
        type: 'login',
        encrypted_data: 'x',
        encrypted_item_key: 'y',
      })
    ).toThrow(/session changed or expired/i)
    expect(fetched).toBe(false)
    expect(useVaultStore.getState().keys).toBeNull()
    expect(useVaultStore.getState().subject).toBeNull()
    expect(qc.getQueryData(['profile'])).toBeUndefined()

    // Re-unlock as user-b, then clear session cookies to simulate remote sign-out.
    useVaultStore.getState().unlock(fakeKeys)
    clearAuthTokens()
    expect(() => folderServices.store({ encrypted_name: 'enc' })).toThrow(/session changed/i)
    expect(fetched).toBe(false)
    expect(useVaultStore.getState().keys).toBeNull()
    expect(() => assertVaultWriteSession()).toThrow()
  })

  test('cross-tab sync events lock vault, clear cache, and redirect on sign-out', () => {
    const qc = getQueryClient()
    setAuthTokens({ accessToken: makeJwt('user-a'), refreshToken: 'ref-a' })
    useVaultStore.getState().unlock(fakeKeys)
    qc.setQueryData(['profile'], { user: { id: 'user-a' } })

    handleIncomingSyncEvent({
      type: 'account-switch',
      sub: 'user-b',
      sourceId: 'other-tab',
      ts: Date.now(),
    })
    expect(useVaultStore.getState().keys).toBeNull()
    expect(qc.getQueryData(['profile'])).toBeUndefined()

    // Same-sub account-switch keeps the active unlocked vault intact.
    useVaultStore.getState().unlock(fakeKeys)
    handleIncomingSyncEvent({
      type: 'account-switch',
      sub: 'user-a',
      sourceId: 'other-tab',
      ts: Date.now(),
    })
    expect(useVaultStore.getState().keys).toBe(fakeKeys)

    // Remote sign-out locks, clears cache, and redirects to /sign-in.
    qc.setQueryData(['profile'], { user: { id: 'user-a' } })
    handleIncomingSyncEvent({
      type: 'sign-out',
      sourceId: 'other-tab',
      ts: Date.now(),
    })
    expect(useVaultStore.getState().keys).toBeNull()
    expect(qc.getQueryData(['profile'])).toBeUndefined()
    expect(assignedUrl).toBe('/sign-in')
  })

  test('signOut, resetPassword, and cross-account storeSignIn broadcast sync events', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch

    setAuthTokens({ accessToken: makeJwt('user-a'), refreshToken: 'ref-a' })
    useVaultStore.getState().unlock(fakeKeys)

    // Same-user token rotation (e.g. confirmTotp) preserves unlocked vault.
    storeSignIn({ access_token: makeJwt('user-a'), refresh_token: 'ref-a2' })
    expect(useVaultStore.getState().keys).toBe(fakeKeys)

    // Different-user sign-in locks vault and broadcasts account-switch.
    storageWrites.length = 0
    storeSignIn({ access_token: makeJwt('user-b'), refresh_token: 'ref-b' })
    expect(useVaultStore.getState().keys).toBeNull()
    expect(
      storageWrites.some(
        (entry) =>
          entry.key === VAULT_SYNC_STORAGE_KEY &&
          JSON.parse(entry.value).type === 'account-switch' &&
          JSON.parse(entry.value).sub === 'user-b'
      )
    ).toBe(true)

    // signOut broadcasts sign-out and locks vault.
    useVaultStore.getState().unlock(fakeKeys)
    storageWrites.length = 0
    await signOut()
    expect(useVaultStore.getState().keys).toBeNull()
    expect(
      storageWrites.some(
        (entry) =>
          entry.key === VAULT_SYNC_STORAGE_KEY && JSON.parse(entry.value).type === 'sign-out'
      )
    ).toBe(true)

    // resetPassword broadcasts sign-out and locks vault.
    setAuthTokens({ accessToken: makeJwt('user-b'), refreshToken: 'ref-b' })
    useVaultStore.getState().unlock(fakeKeys)
    storageWrites.length = 0
    await resetPassword('reset-tok', 'new-password-123')
    expect(useVaultStore.getState().keys).toBeNull()
    expect(
      storageWrites.some(
        (entry) =>
          entry.key === VAULT_SYNC_STORAGE_KEY && JSON.parse(entry.value).type === 'sign-out'
      )
    ).toBe(true)
  })

  test('SEC-31: post-401 token refresh aborts replay when session switches to another account', async () => {
    setAuthTokens({ accessToken: makeJwt('user-a'), refreshToken: 'ref-a' })
    useVaultStore.getState().unlock(fakeKeys)

    let itemWriteCalls = 0
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/v1/items')) {
        itemWriteCalls++
        // Simulate Tab 2 signing into User B while User A's write returned 401.
        setAuthTokens({ accessToken: makeJwt('user-b'), refreshToken: 'ref-b' })
        return new Response(JSON.stringify({ message: 'unauthorized' }), { status: 401 })
      }
      if (url.includes('/token/refresh')) {
        return new Response(
          JSON.stringify({ access_token: makeJwt('user-b'), refresh_token: 'ref-b2' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch

    await expect(
      request('POST', '/v1/items', { body: { encrypted_data: 'user-a-secret' } })
    ).rejects.toThrow(/session changed/i)
    // User A's request must NOT have been replayed under User B's token,
    // and User B's cookies must remain intact.
    expect(itemWriteCalls).toBe(1)
    expect(useVaultStore.getState().keys).toBeNull()
    expect(getStoredSessionSubject()).toBe('user-b')
    expect(assignedUrl).toBeNull()
  })

  test('SEC-32: in-flight unlock after 15m expiry cannot bind User A keys to User B', () => {
    // Only refresh cookie present (15m access cookie expired -> getStoredSessionSubject() === null).
    document.cookie = 'authRefreshToken=ref-a; Path=/'
    expect(getStoredSessionSubject()).toBeNull()

    // UnlockForm begins unlocking User A's keys with expectedSubject = 'user-a'.
    const finishA = startUnlock('user-a')

    // Tab 2 signs into User B and broadcasts account-switch while Tab 1 is still locked.
    setAuthTokens({ accessToken: makeJwt('user-b'), refreshToken: 'ref-b' })
    handleIncomingSyncEvent({
      type: 'account-switch',
      sub: 'user-b',
      sourceId: 'tab-2',
      ts: Date.now(),
    })

    // User A's Argon2 finishes: keys must be dropped.
    finishA(fakeKeys)
    expect(useVaultStore.getState().keys).toBeNull()
    expect(useVaultStore.getState().subject).toBeNull()

    // Even without an incoming sync event, subject mismatch drops the keys.
    clearAuthTokens()
    document.cookie = 'authRefreshToken=ref-a; Path=/'
    const finishA2 = startUnlock('user-a')
    setAuthTokens({ accessToken: makeJwt('user-b'), refreshToken: 'ref-b' })
    finishA2(fakeKeys)
    expect(useVaultStore.getState().keys).toBeNull()

    // Same-user post-15m unlock (no account switch) succeeds and binds to 'user-a'.
    clearAuthTokens()
    document.cookie = 'authRefreshToken=ref-a; Path=/'
    const finishSameUser = startUnlock('user-a')
    finishSameUser(fakeKeys)
    expect(useVaultStore.getState().keys).toBe(fakeKeys)
    expect(useVaultStore.getState().subject).toBe('user-a')

    // Unbound state.subject === null fails closed immediately when a session exists.
    useVaultStore.getState().unlock(fakeKeys, null)
    expect(useVaultStore.getState().keys).toBeNull()
    expect(() => assertVaultWriteSession()).toThrow()
  })
})
