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
const { startSession, SUPER_USER_QUERY_KEY } = await import('./email-auth')
const { requireSession } = await import('./handler')
const { clearAuthTokens, getStoredAccessToken, setAuthTokens } = await import('./token-storage')

const originalAdapter = api.defaults.adapter

let prevWindowDescriptor: PropertyDescriptor | undefined
let prevDocumentDescriptor: PropertyDescriptor | undefined
let cookieJar = ''

function installBrowserMocks() {
  prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  cookieJar = ''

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
  getQueryClient().clear()
})

afterEach(() => {
  api.defaults.adapter = originalAdapter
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
})
