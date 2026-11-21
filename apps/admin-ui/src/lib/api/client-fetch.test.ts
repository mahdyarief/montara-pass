import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

let cookieJar = ''
let assignedUrl: string | null = null
const mockLocation = {
  origin: 'https://admin.example.com',
  protocol: 'https:',
  pathname: '/dashboard',
  assign(url: string) {
    assignedUrl = url
  },
}

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: { location: mockLocation },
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
  },
})

const { api, isRecoverableAuthUrl } = await import('./client-fetch')
const { clearAuthTokens, getStoredAccessToken, getStoredRefreshToken, setAuthTokens } =
  await import('../auth/token-storage')

const originalAdapter = api.defaults.adapter

function axiosErrorResponse(config: InternalAxiosRequestConfig, status: number, message: string) {
  return Promise.reject({
    isAxiosError: true,
    config,
    message,
    response: { status, statusText: message, data: { message }, headers: {}, config },
  })
}

beforeEach(() => {
  cookieJar = ''
  assignedUrl = null
  mockLocation.pathname = '/dashboard'
  clearAuthTokens()
})

afterEach(() => {
  api.defaults.adapter = originalAdapter
})

describe('admin-ui 401 handling', () => {
  test('isRecoverableAuthUrl excludes password, totp, passkey, and token routes', () => {
    expect(isRecoverableAuthUrl('/api/v1/auth/email-password/sign-in')).toBe(false)
    expect(isRecoverableAuthUrl('/api/v1/auth/totp/verify')).toBe(false)
    expect(isRecoverableAuthUrl('/api/v1/auth/passkey/second-factor/verify')).toBe(false)
    expect(isRecoverableAuthUrl('/api/v1/auth/token')).toBe(false)
    expect(isRecoverableAuthUrl('/api/v1/auth/token/refresh')).toBe(false)

    expect(isRecoverableAuthUrl('/api/v1/plans/all')).toBe(true)
    expect(isRecoverableAuthUrl('/api/v1/auth/me')).toBe(true)
  })

  test('does not redirect on 401 from /passkey/ or /token', async () => {
    setAuthTokens({ accessToken: 'acc-1', refreshToken: 'ref-1' })
    mockLocation.pathname = '/auth/callback'

    api.defaults.adapter = ((config: InternalAxiosRequestConfig) =>
      axiosErrorResponse(config, 401, 'wrong passkey')) as AxiosAdapter

    await expect(api.post('/api/v1/auth/passkey/second-factor/verify')).rejects.toMatchObject({
      response: { status: 401 },
    })
    expect(assignedUrl).toBeNull()
    expect(getStoredAccessToken()).toBe('acc-1')

    await expect(api.post('/api/v1/auth/token')).rejects.toMatchObject({
      response: { status: 401 },
    })
    expect(assignedUrl).toBeNull()
    expect(getStoredAccessToken()).toBe('acc-1')
  })

  test('refreshes expired token and replays request once', async () => {
    setAuthTokens({ accessToken: 'old-acc', refreshToken: 'ref-1' })

    api.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      if (config.url === '/api/v1/auth/token/refresh') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: { access_token: 'new-acc', refresh_token: 'ref-2' },
        }
      }
      if (config.headers.Authorization === 'Bearer old-acc') {
        return axiosErrorResponse(config, 401, 'expired')
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { data: [] },
      }
    }) as AxiosAdapter

    const res = await api.get('/api/v1/plans/all')
    expect(res.status).toBe(200)
    expect(getStoredAccessToken()).toBe('new-acc')
    expect(getStoredRefreshToken()).toBe('ref-2')
    expect(assignedUrl).toBeNull()
  })

  test('clears tokens and redirects when /token/refresh fails with 400 or 403', async () => {
    for (const refreshStatus of [400, 403]) {
      cookieJar = ''
      assignedUrl = null
      setAuthTokens({ accessToken: 'old-acc', refreshToken: 'dead-ref' })

      api.defaults.adapter = ((config: InternalAxiosRequestConfig) => {
        if (config.url === '/api/v1/auth/token/refresh') {
          return axiosErrorResponse(config, refreshStatus, 'refresh rejected')
        }
        return axiosErrorResponse(config, 401, 'unauthorized')
      }) as AxiosAdapter

      await expect(api.get('/api/v1/plans/all')).rejects.toMatchObject({
        response: { status: 401 },
      })
      expect(getStoredAccessToken()).toBeNull()
      expect(getStoredRefreshToken()).toBeNull()
      expect(assignedUrl).toBe('/sign-in')
    }
  })
})
