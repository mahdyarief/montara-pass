import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'

import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

// Ensure browser globals exist before importing token-storage (which checks
// `typeof window !== 'undefined'` at module evaluation time), without
// clobbering globals already defined by another test file.
if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        origin: 'https://admin.example.com',
        protocol: 'https:',
        pathname: '/auth/callback',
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
const { clearPendingOidcSignIn, completeOidcSignIn, startOidcSignIn } =
  await import('./redirect-auth')
const { clearAuthTokens, getStoredAccessToken } = await import('./token-storage')

const originalAdapter = api.defaults.adapter

let prevWindowDescriptor: PropertyDescriptor | undefined
let prevDocumentDescriptor: PropertyDescriptor | undefined
let cookieJar = ''
let cookieWrites: string[] = []
let assignedUrl: string | null = null
let protocol = 'https:'

function installBrowserMocks() {
  prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')

  cookieJar = ''
  cookieWrites = []
  assignedUrl = null
  protocol = 'https:'

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        origin: 'https://admin.example.com',
        get protocol() {
          return protocol
        },
        pathname: '/auth/callback',
        assign(url: string) {
          assignedUrl = url
        },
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
        cookieWrites.push(entry)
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

describe('admin-ui OIDC redirect flow guard (SEC-18)', () => {
  test('startOidcSignIn sets the callback-scoped pending cookie before redirecting', async () => {
    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      expect(config.url).toBe('/v1/auth/oauth2/authorize/oidc')
      expect(config.params).toEqual({
        redirect_to: 'https://admin.example.com/auth/callback',
      })
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { auth_url: 'https://idp.example.com/authorize?state=abc' },
      }
    }) as AxiosAdapter

    await startOidcSignIn()

    expect(assignedUrl).toBe('https://idp.example.com/authorize?state=abc')
    expect(cookieJar).toContain('adminOidcPending=1')
    expect(cookieWrites).toContain(
      'adminOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax; Secure'
    )
  })

  test('startOidcSignIn omits Secure attribute on HTTP origins', async () => {
    protocol = 'http:'
    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => ({
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: { auth_url: 'https://idp.example.com/authorize' },
    })) as AxiosAdapter

    await startOidcSignIn()

    expect(cookieWrites).toContain(
      'adminOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax'
    )
  })

  test('completeOidcSignIn rejects without calling /token or /sign-out when pending cookie is missing', async () => {
    const requestedUrls: string[] = []
    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      requestedUrls.push(config.url ?? '')
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {},
      }
    }) as AxiosAdapter

    await expect(completeOidcSignIn()).rejects.toThrow(
      'No sign-in is in progress. Start from the sign-in page.'
    )
    expect(requestedUrls).toEqual([])
    expect(getStoredAccessToken()).toBeNull()
  })

  test('completeOidcSignIn consumes and clears the pending cookie before calling /token', async () => {
    document.cookie = 'adminOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax; Secure'
    cookieWrites = []

    const requestedUrls: string[] = []
    let cookieDuringTokenCall = ''

    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      requestedUrls.push(config.url ?? '')
      if (config.url === '/v1/auth/token') {
        cookieDuringTokenCall = document.cookie
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: { access_token: 'oidc-acc', refresh_token: 'oidc-ref' },
        }
      }
      if (config.url === '/v1/me/role') {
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

    await completeOidcSignIn()

    expect(cookieDuringTokenCall).not.toContain('adminOidcPending')
    expect(cookieWrites[0]).toBe(
      'adminOidcPending=; Path=/auth/callback; Max-Age=0; SameSite=Lax; Secure'
    )
    expect(requestedUrls).toEqual(['/v1/auth/token', '/v1/me/role'])
    expect(getStoredAccessToken()).toBe('oidc-acc')

    // Replaying completeOidcSignIn fails closed without issuing another /token request.
    requestedUrls.length = 0
    await expect(completeOidcSignIn()).rejects.toThrow(
      'No sign-in is in progress. Start from the sign-in page.'
    )
    expect(requestedUrls).toEqual([])
  })

  test('clearPendingOidcSignIn clears the callback-scoped pending cookie', () => {
    document.cookie = 'adminOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax; Secure'
    cookieWrites = []

    clearPendingOidcSignIn()

    expect(cookieJar).not.toContain('adminOidcPending')
    expect(cookieWrites).toContain(
      'adminOidcPending=; Path=/auth/callback; Max-Age=0; SameSite=Lax; Secure'
    )
  })
})
