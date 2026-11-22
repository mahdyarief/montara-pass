import type { Models } from '@montara-pass/shared/api/models'
import type { ReactElement } from 'react'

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

const { createUserKeys, encryptNewItem } = await import('@montara-pass/shared/crypto/vault')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { default: ErrorBoundary } = await import('@/components/block/common/error-boundary')
const { decryptItems } = await import('@/hooks/use-vault')
const { authServices } = await import('@/lib/api/services/auth')
const { folderServices } = await import('@/lib/api/services/folder')
const { itemServices } = await import('@/lib/api/services/item')
const { passkeyServices } = await import('@/lib/api/services/passkey')
const { securityServices } = await import('@/lib/api/services/security')
const { sessionServices } = await import('@/lib/api/services/session')
const { scrubResetToken } = await import('@/lib/auth/reset-token')
const { clearAuthTokens, setAuthTokens } = await import('@/lib/auth/token-storage')
const { lockVaultLocally, useVaultStore } = await import('@/lib/stores/vault')
const { searchUuid, validateVaultSearch } = await import('@/lib/vault-search')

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

let prevWindowDescriptor: PropertyDescriptor | undefined
let prevDocumentDescriptor: PropertyDescriptor | undefined
let cookieJar = ''
const originalFetch = globalThis.fetch

function installGlobals() {
  prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  cookieJar = ''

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
}

beforeEach(() => {
  installGlobals()
  clearAuthTokens()
  lockVaultLocally({ clearAllQueries: true })
})

afterEach(() => {
  globalThis.fetch = originalFetch
  lockVaultLocally({ clearAllQueries: true })
  if (prevWindowDescriptor) Object.defineProperty(globalThis, 'window', prevWindowDescriptor)
  if (prevDocumentDescriptor) Object.defineProperty(globalThis, 'document', prevDocumentDescriptor)
})

describe('SEC-05: per-item decrypt isolation and ErrorBoundary recovery', () => {
  test('decryptItems isolates a poisoned shared item so healthy items still decrypt', async () => {
    const owner = await createUserKeys('owner-master-password-sec05')
    const goodEnc = await encryptNewItem(
      owner.keys,
      { name: 'Healthy Login', username: 'alice', password: 'good-password' },
      'login'
    )
    // Poisoned item with non-string fields that fail ItemSecretSchema.parse().
    const poisonedEnc = await encryptNewItem(
      owner.keys,
      { name: { nested: true } as unknown as string, password: ['bad'] as unknown as string },
      'login'
    )

    const now = new Date().toISOString()
    const base = {
      type: 'login',
      folder_id: null,
      favorite: false,
      role: 'viewer',
      revision: 1,
      created_at: now,
      updated_at: now,
    }
    const items: Models.Item[] = [
      { ...base, id: '11111111-1111-4111-8111-111111111111', ...goodEnc },
      { ...base, id: '22222222-2222-4222-8222-222222222222', ...poisonedEnc },
    ]

    const decrypted = await decryptItems(owner.keys, items)
    expect(decrypted).toHaveLength(2)
    expect(decrypted[0].secret?.name).toBe('Healthy Login')
    expect(decrypted[1].secret).toBeNull()
  })

  test('ErrorBoundary renders recovery UI when an exception is caught', () => {
    const boundary = new ErrorBoundary({
      children: createElement('div', null, 'healthy'),
    })
    expect(renderToStaticMarkup(boundary.render() as ReactElement)).toContain('healthy')

    boundary.state = ErrorBoundary.getDerivedStateFromError(new Error('Malformed item crash'))
    const html = renderToStaticMarkup(boundary.render() as ReactElement)
    expect(html).toContain('Something went wrong')
    expect(html).toContain('Try again')
    expect(html).toContain('Reload page')
  })
})

describe('SEC-17: UUID search validation and service path encoding', () => {
  test('validateVaultSearch keeps valid UUIDs and discards traversal/non-UUID params', () => {
    const validItem = '123e4567-e89b-12d3-a456-426614174000'
    const validFolder = '987fcdeb-51a2-43d7-b890-123456789abc'

    expect(
      validateVaultSearch({
        item: validItem,
        folder: validFolder,
        type: 'login',
        favorite: 'true',
      })
    ).toEqual({
      item: validItem,
      folder: validFolder,
      type: 'login',
      favorite: true,
    })

    expect(
      validateVaultSearch({
        item: '../billing/portal?foo=1#bar',
        folder: '../../v1/keys/public',
      })
    ).toEqual({
      item: undefined,
      folder: undefined,
      type: undefined,
      favorite: undefined,
    })

    expect(searchUuid('not-a-uuid')).toBeUndefined()
    expect(searchUuid(`${validItem}/../other`)).toBeUndefined()
  })

  test('API services percent-encode dynamic path segments to block path traversal', async () => {
    const requestedUrls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input))
      return new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as unknown as typeof fetch

    setAuthTokens({ accessToken: makeJwt('user-a'), refreshToken: 'ref-a' })
    useVaultStore.getState().unlock({
      vaultKey: {} as CryptoKey,
      privateKey: {} as CryptoKey,
      publicKey: {} as CryptoKey,
    })

    const evilId = '../billing/portal?x=1#frag'
    const evilUser = '../admin?role=owner'
    const encodedId = encodeURIComponent(evilId)
    const encodedUser = encodeURIComponent(evilUser)

    await itemServices.get(evilId)
    await itemServices.update(evilId, { encrypted_data: 'a', revision: 1 })
    await itemServices.setMemberRole(evilId, evilUser, 'viewer')
    await itemServices.removeMember(evilId, evilUser)
    await folderServices.update(evilId, { encrypted_name: 'a' })
    await folderServices.delete(evilId)
    await passkeyServices.remove(evilId)
    await sessionServices.revoke(evilId)
    await securityServices.remove(evilId)
    await authServices.authorize('../evil', 'https://pass.example.com/auth/callback')

    expect(requestedUrls[0]).toEndWith(`/v1/items/${encodedId}`)
    expect(requestedUrls[1]).toEndWith(`/v1/items/${encodedId}`)
    expect(requestedUrls[2]).toEndWith(`/v1/items/${encodedId}/members/${encodedUser}`)
    expect(requestedUrls[3]).toEndWith(`/v1/items/${encodedId}/members/${encodedUser}`)
    expect(requestedUrls[4]).toEndWith(`/v1/folders/${encodedId}`)
    expect(requestedUrls[5]).toEndWith(`/v1/folders/${encodedId}`)
    expect(requestedUrls[6]).toEndWith(`/v1/passkeys/${encodedId}`)
    expect(requestedUrls[7]).toEndWith(`/v1/sessions/${encodedId}`)
    expect(requestedUrls[8]).toEndWith(`/v1/ip-blocks/${encodedId}`)
    expect(requestedUrls[9]).toContain(`/v1/auth/oauth2/authorize/${encodeURIComponent('../evil')}`)
  })
})

describe('SEC-21: reset password token scrubbing', () => {
  test('captures token in state and strips it from URL without clearing captured value', () => {
    let capturedToken: string | undefined
    let scrubCount = 0

    // Initial mount with ?token=secret-reset-token
    const scrubbedFirst = scrubResetToken(
      'secret-reset-token',
      (tok) => {
        capturedToken = tok
      },
      () => {
        scrubCount++
      }
    )
    expect(scrubbedFirst).toBe(true)
    expect(capturedToken).toBe('secret-reset-token')
    expect(scrubCount).toBe(1)

    // Subsequent render after URL is stripped (searchToken === undefined) preserves state.
    const scrubbedSecond = scrubResetToken(
      undefined,
      (tok) => {
        capturedToken = tok
      },
      () => {
        scrubCount++
      }
    )
    expect(scrubbedSecond).toBe(false)
    expect(capturedToken).toBe('secret-reset-token')
    expect(scrubCount).toBe(1)
  })
})
