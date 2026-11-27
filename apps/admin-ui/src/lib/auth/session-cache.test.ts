import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'

import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { QueryClient } from '@tanstack/react-query'
import { isRedirect } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

// Ensure browser globals exist before importing token-storage, without
// clobbering globals already defined by another test file.
if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        origin: 'https://admin.example.com',
        protocol: 'https:',
        pathname: '/dashboard',
        assign() {},
      },
    },
  })
}
if (typeof globalThis.document === 'undefined') {
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { cookie: '' },
  })
}

const { api } = await import('../api/client-fetch')
const { SIGN_IN_PATH } = await import('../constants/auth')
const { signOut, startSession, SUPER_USER_QUERY_KEY } = await import('./email-auth')
const { requireSession } = await import('./handler')
const { ADMIN_SESSION_SYNC_STORAGE_KEY, handleIncomingAdminSyncEvent, setActiveAdminSubject } =
  await import('./session-sync')
const { clearAuthTokens, getStoredAccessToken, getStoredSessionSubject, setAuthTokens } =
  await import('./token-storage')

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

const originalAdapter = api.defaults.adapter

let prevWindowDescriptor: PropertyDescriptor | undefined
let prevDocumentDescriptor: PropertyDescriptor | undefined
let cookieJar = ''
let assignedUrl: string | null = null
const storageWrites: Array<{ key: string; value: string }> = []

function installBrowserMocks() {
  prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  cookieJar = ''
  assignedUrl = null
  storageWrites.length = 0

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        origin: 'https://admin.example.com',
        protocol: 'https:',
        pathname: '/dashboard',
        assign(url: string) {
          assignedUrl = url
        },
      },
      localStorage: {
        setItem(key: string, value: string) {
          storageWrites.push({ key, value })
        },
        getItem: () => null,
      },
      addEventListener: () => {},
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
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
              const idx = part.indexOf('=')
              return [part.slice(0, idx), part.slice(idx + 1)] as [string, string]
            })
        )
        if (attrs.some((attr) => attr.toLowerCase().startsWith('max-age=0'))) {
          map.delete(name)
        } else {
          map.set(name, value)
        }
        cookieJar = [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      },
    },
  })
}

function restoreBrowserMocks() {
  if (prevWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', prevWindowDescriptor)
  }
  if (prevDocumentDescriptor) {
    Object.defineProperty(globalThis, 'document', prevDocumentDescriptor)
  }
}

beforeEach(() => {
  installBrowserMocks()
  clearAuthTokens()
  setActiveAdminSubject(null)
  getQueryClient().clear()
})

afterEach(() => {
  api.defaults.adapter = originalAdapter
  setActiveAdminSubject(null)
  getQueryClient().clear()
  restoreBrowserMocks()
})

describe('admin-ui query cache isolation (SEC-19)', () => {
  test('requireSession clears provided queryClient before redirecting when session is missing', () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(SUPER_USER_QUERY_KEY, true)
    queryClient.setQueryData(['profile'], { email: 'admin-a@example.com' })

    let thrown: unknown
    try {
      requireSession(queryClient)
    } catch (err) {
      thrown = err
    }

    expect(isRedirect(thrown)).toBe(true)
    expect((thrown as { options?: { to?: string; replace?: boolean } }).options).toMatchObject({
      to: SIGN_IN_PATH,
      replace: true,
    })
    expect(queryClient.getQueryData(SUPER_USER_QUERY_KEY)).toBeUndefined()
    expect(queryClient.getQueryData(['profile'])).toBeUndefined()
  })

  test('requireSession clears default app queryClient when called without arguments', () => {
    const appQueryClient = getQueryClient()
    appQueryClient.setQueryData(['sessions'], [{ id: 'sess-1' }])

    let thrown: unknown
    try {
      requireSession()
    } catch (err) {
      thrown = err
    }

    expect(isRedirect(thrown)).toBe(true)
    expect(appQueryClient.getQueryData(['sessions'])).toBeUndefined()
  })

  test('requireSession preserves queryClient when a session token is stored', () => {
    setAuthTokens({ accessToken: 'acc-1', refreshToken: 'ref-1' })
    const queryClient = new QueryClient()
    queryClient.setQueryData(['profile'], { email: 'admin-a@example.com' })

    expect(() => requireSession(queryClient)).not.toThrow()
    expect(queryClient.getQueryData(['profile'])).toEqual({ email: 'admin-a@example.com' })
  })

  test('startSession clears cached queries before storing new tokens and verifying role', async () => {
    const appQueryClient = getQueryClient()
    appQueryClient.setQueryData(SUPER_USER_QUERY_KEY, true)
    appQueryClient.setQueryData(['profile'], { email: 'admin-a@example.com' })
    appQueryClient.setQueryData(['activity'], [{ ip: '198.51.100.1' }])

    let profileDuringRoleCheck: unknown = 'not-checked'
    let superUserDuringRoleCheck: unknown = 'not-checked'

    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      if (config.url === '/v1/me/role') {
        profileDuringRoleCheck = appQueryClient.getQueryData(['profile'])
        superUserDuringRoleCheck = appQueryClient.getQueryData(SUPER_USER_QUERY_KEY)
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: { data: { role: 'super_user' } },
        }
      }
      throw new Error(`Unexpected request: ${config.url}`)
    }) as AxiosAdapter

    await startSession({ access_token: 'admin-b-acc', refresh_token: 'admin-b-ref' })

    expect(profileDuringRoleCheck).toBeUndefined()
    expect(superUserDuringRoleCheck).toBeUndefined()
    expect(appQueryClient.getQueryData(['activity'])).toBeUndefined()
    expect(getStoredAccessToken()).toBe('admin-b-acc')
  })

  test('startSession clears cached queries even when sign-in payload has no access_token', async () => {
    const appQueryClient = getQueryClient()
    appQueryClient.setQueryData(['profile'], { email: 'admin-a@example.com' })

    await expect(startSession({ access_token: '', refresh_token: '' })).rejects.toThrow(
      'The server did not start a session. Try signing in again.'
    )
    expect(appQueryClient.getQueryData(['profile'])).toBeUndefined()
  })

  test('SEC-33: cross-tab sign-out and account-switch events clear admin query cache and redirect on sign-out', async () => {
    const appQueryClient = getQueryClient()
    setAuthTokens({ accessToken: makeJwt('admin-a'), refreshToken: 'ref-a' })
    setActiveAdminSubject('admin-a', appQueryClient)
    appQueryClient.setQueryData(['profile'], { email: 'admin-a@example.com' })
    appQueryClient.setQueryData(SUPER_USER_QUERY_KEY, true)

    // Remote account-switch clears Admin A's cached views.
    handleIncomingAdminSyncEvent(
      { type: 'account-switch', sub: 'admin-b', sourceId: 'other-tab', ts: Date.now() },
      appQueryClient
    )
    expect(appQueryClient.getQueryData(['profile'])).toBeUndefined()
    expect(appQueryClient.getQueryData(SUPER_USER_QUERY_KEY)).toBeUndefined()

    // requireSession detects sub mismatch directly from cookies and clears stale cache.
    setAuthTokens({ accessToken: makeJwt('admin-a'), refreshToken: 'ref-a' })
    appQueryClient.setQueryData(['totp'], { enabled: true })
    requireSession(appQueryClient)
    expect(appQueryClient.getQueryData(['totp'])).toBeUndefined()

    // Remote sign-out clears cache and redirects to sign-in.
    appQueryClient.setQueryData(['profile'], { email: 'admin-a@example.com' })
    handleIncomingAdminSyncEvent(
      { type: 'sign-out', sourceId: 'other-tab', ts: Date.now() },
      appQueryClient
    )
    expect(appQueryClient.getQueryData(['profile'])).toBeUndefined()
    expect(assignedUrl).toBe(SIGN_IN_PATH)

    // Local signOut broadcasts sign-out event.
    storageWrites.length = 0
    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => ({
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: {},
    })) as AxiosAdapter
    await signOut()
    expect(
      storageWrites.some(
        (entry) =>
          entry.key === ADMIN_SESSION_SYNC_STORAGE_KEY &&
          JSON.parse(entry.value).type === 'sign-out'
      )
    ).toBe(true)
  })

  test('SEC-31/SEC-33: post-401 refresh aborts replay on admin sub switch and 401 fallback clears cache', async () => {
    const appQueryClient = getQueryClient()
    setAuthTokens({ accessToken: makeJwt('admin-a'), refreshToken: 'ref-a' })
    setActiveAdminSubject('admin-a', appQueryClient)
    appQueryClient.setQueryData(['users'], ['alice'])

    let mutationCalls = 0
    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      if (config.url === '/v1/ip-blocks') {
        mutationCalls++
        // Admin B signs into Tab 2 while Admin A's write gets 401.
        setAuthTokens({ accessToken: makeJwt('admin-b'), refreshToken: 'ref-b' })
        const err = new Error('Unauthorized') as Error & {
          config: InternalAxiosRequestConfig
          response: { status: number; data: unknown }
        }
        err.config = config
        err.response = { status: 401, data: { message: 'unauthorized' } }
        throw err
      }
      if (config.url === '/v1/auth/token/refresh') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: { access_token: makeJwt('admin-b'), refresh_token: 'ref-b2' },
        }
      }
      throw new Error(`Unexpected request: ${config.url}`)
    }) as AxiosAdapter

    await expect(api.post('/v1/ip-blocks', { ip: '1.2.3.4' })).rejects.toThrow(/session changed/i)
    expect(mutationCalls).toBe(1)
    expect(appQueryClient.getQueryData(['users'])).toBeUndefined()
    expect(getStoredSessionSubject()).toBe('admin-b')
  })
})
