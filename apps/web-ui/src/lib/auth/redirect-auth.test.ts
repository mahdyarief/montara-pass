import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        origin: 'https://pass.example.com',
        protocol: 'https:',
        pathname: '/auth/callback',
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
const { clearPendingRedirectSignIn, completeRedirectSignIn, startRedirectSignIn } =
  await import('./redirect-auth')
const { clearAuthTokens, getStoredAccessToken } = await import('./token-storage')

const originalFetch = globalThis.fetch
let prevWindowDescriptor: PropertyDescriptor | undefined
let prevDocumentDescriptor: PropertyDescriptor | undefined
let prevLocalStorageDescriptor: PropertyDescriptor | undefined
let cookieJar = ''
let cookieWrites: string[] = []
let assignedUrl: string | null = null
let protocol = 'https:'

function installBrowserMocks() {
  prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  prevLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

  cookieJar = ''
  cookieWrites = []
  assignedUrl = null
  protocol = 'https:'

  const mockLocalStorage = {
    getItem: () => null,
    setItem: () => {},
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
        get protocol() {
          return protocol
        },
        pathname: '/auth/callback',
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
      addEventListener: () => {},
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
  if (prevLocalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDescriptor)
  }
}

beforeEach(() => {
  installBrowserMocks()
  clearAuthTokens()
  getQueryClient().clear()
})

afterEach(() => {
  globalThis.fetch = originalFetch
  getQueryClient().clear()
  restoreBrowserMocks()
})

describe('web-ui redirect sign-in flow guard (SEC-18)', () => {
  test('startRedirectSignIn sets the callback-scoped webOidcPending cookie before redirecting', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      expect(url).toContain('/v1/auth/oauth2/authorize/google')
      expect(url).toContain(
        `redirect_to=${encodeURIComponent('https://pass.example.com/auth/callback')}`
      )
      return new Response(
        JSON.stringify({ auth_url: 'https://accounts.google.com/o/oauth2/auth' }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    }) as unknown as typeof fetch

    await startRedirectSignIn('google')

    expect(assignedUrl).toBe('https://accounts.google.com/o/oauth2/auth')
    expect(cookieJar).toContain('webOidcPending=1')
    expect(cookieWrites).toContain(
      'webOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax; Secure'
    )
  })

  test('startRedirectSignIn omits Secure attribute on HTTP origins', async () => {
    protocol = 'http:'
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ auth_url: 'https://accounts.google.com/o/oauth2/auth' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch

    await startRedirectSignIn('google')

    expect(cookieWrites).toContain(
      'webOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax'
    )
  })

  test('completeRedirectSignIn rejects without calling /v1/auth/token when pending cookie is missing', async () => {
    const requestedUrls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input))
      return new Response(JSON.stringify({}), { status: 200 })
    }) as unknown as typeof fetch

    await expect(completeRedirectSignIn()).rejects.toThrow(
      'No sign-in is in progress. Start from the sign-in page.'
    )
    expect(requestedUrls).toEqual([])
    expect(getStoredAccessToken()).toBeNull()
  })

  test('completeRedirectSignIn clears pending cookie before /v1/auth/token and prevents replay', async () => {
    document.cookie = 'webOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax; Secure'
    cookieWrites = []

    const requestedUrls: string[] = []
    let cookieDuringTokenCall = ''

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input))
      cookieDuringTokenCall = document.cookie
      return new Response(
        JSON.stringify({ access_token: 'redirect-acc', refresh_token: 'redirect-ref' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    await completeRedirectSignIn()

    expect(cookieDuringTokenCall).not.toContain('webOidcPending')
    expect(cookieWrites[0]).toBe(
      'webOidcPending=; Path=/auth/callback; Max-Age=0; SameSite=Lax; Secure'
    )
    expect(requestedUrls).toHaveLength(1)
    expect(requestedUrls[0]).toContain('/v1/auth/token')
    expect(getStoredAccessToken()).toBe('redirect-acc')

    // Replaying fails closed without issuing another request.
    requestedUrls.length = 0
    await expect(completeRedirectSignIn()).rejects.toThrow(
      'No sign-in is in progress. Start from the sign-in page.'
    )
    expect(requestedUrls).toEqual([])
  })

  test('clearPendingRedirectSignIn clears the callback-scoped cookie', () => {
    document.cookie = 'webOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax; Secure'
    cookieWrites = []

    clearPendingRedirectSignIn()

    expect(cookieJar).not.toContain('webOidcPending')
    expect(cookieWrites).toContain(
      'webOidcPending=; Path=/auth/callback; Max-Age=0; SameSite=Lax; Secure'
    )
  })
})
