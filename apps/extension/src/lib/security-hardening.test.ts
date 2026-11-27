import { beforeEach, describe, expect, it } from 'bun:test'

import { getProfile, SignedOutError } from './api'
import { fetchIcon, isPrivateOrLoopbackHost } from './icon'
import { safeAppUrl } from './origin'
import {
  beginPasskeyCeremony,
  cancelAllPasskeyCeremonies,
  PASSKEY_PREFIX,
} from './passkey-ceremony'
import { checkPeerPin, savePeerPin, verifyRecipientEmail } from './peer-pins'
import { ServerFormSchema } from './schemas'
import { clearAllPending } from './session'
import { saveSettings, saveTokens, TOKENS_KEY } from './storage'
import { isStyleUnredressed, type StyleSnapshot, watchTopLayer } from './visibility'

function makeJwt(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  const body = btoa(JSON.stringify(payload))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `${header}.${body}.signature`
}

function createStorageArea() {
  const map = new Map<string, unknown>()
  return {
    map,
    async get(keys?: string | string[] | null) {
      if (keys === null || keys === undefined) return Object.fromEntries(map.entries())
      const list = Array.isArray(keys) ? keys : [keys]
      const out: Record<string, unknown> = {}
      for (const k of list) if (map.has(k)) out[k] = map.get(k)
      return out
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) map.set(k, v)
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) map.delete(k)
    },
  }
}

let localArea = createStorageArea()
let sessionArea = createStorageArea()
let clearedAlarms: string[] = []
let createdWindows: Array<{ opts: unknown; id: number }> = []
let removedWindows: number[] = []
let sentTabMessages: Array<{ tabId: number; message: unknown; opts?: unknown }> = []

function installChromeMock() {
  localArea = createStorageArea()
  sessionArea = createStorageArea()
  clearedAlarms = []
  createdWindows = []
  removedWindows = []
  sentTabMessages = []
  let nextWinId = 100

  ;(globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      getURL(p: string) {
        return `chrome-extension://test-id/${p}`
      },
    },
    storage: {
      local: localArea,
      session: sessionArea,
    },
    alarms: {
      async create() {},
      async clear(name: string) {
        clearedAlarms.push(name)
        return true
      },
    },
    windows: {
      async create(opts: unknown) {
        const id = nextWinId++
        createdWindows.push({ opts, id })
        return { id }
      },
      async remove(id: number) {
        removedWindows.push(id)
      },
    },
    tabs: {
      async sendMessage(tabId: number, message: unknown, opts?: unknown) {
        sentTabMessages.push({ tabId, message, opts })
      },
    },
  }
}

describe('SEC-26: dual-key TOFU peer pins and recipient email verification', () => {
  beforeEach(() => {
    installChromeMock()
  })

  it('detects fresh user_id for pinned email, pinned user_id for different email, and isolates by apiUrl', async () => {
    const fp1 = 'AAAA BBBB CCCC DDDD'
    const fp2 = 'EEEE FFFF 0000 1111'
    const api1 = 'https://api-1.example.com'
    const api2 = 'https://api-2.example.com'

    await savePeerPin('owner-a', 'peer-1', fp1, 'Alice@Example.com', api1)

    expect(await checkPeerPin('owner-a', 'peer-1', fp1, 'alice@example.com', api1)).toEqual({
      status: 'match',
      fingerprint: fp1,
    })

    // Fresh user_id claiming pinned email with a substituted key -> 'changed'.
    expect(await checkPeerPin('owner-a', 'peer-fresh', fp2, 'alice@example.com', api1)).toEqual({
      status: 'changed',
      previousFingerprint: fp1,
      fingerprint: fp2,
    })

    // Pinned user_id returned for a different email -> 'changed'.
    expect(await checkPeerPin('owner-a', 'peer-1', fp1, 'bob@example.com', api1)).toEqual({
      status: 'changed',
      previousFingerprint: fp1,
      fingerprint: fp1,
    })

    // Different server apiUrl is isolated from api1 pins.
    expect(await checkPeerPin('owner-a', 'peer-1', fp2, 'alice@example.com', api2)).toEqual({
      status: 'new',
      fingerprint: fp2,
    })
  })

  it('rejects server-returned recipient email mismatching submitted address', () => {
    expect(verifyRecipientEmail({ email: 'Alice@Example.com' }, ' alice@example.com ')).toBe(true)
    expect(verifyRecipientEmail({ email: 'attacker@evil.com' }, 'alice@example.com')).toBe(false)
    expect(verifyRecipientEmail({ email: '' }, 'alice@example.com')).toBe(false)
    expect(verifyRecipientEmail({}, 'alice@example.com')).toBe(false)
  })
})

describe('SEC-27 / SEC-35: visibility properties, passkey consent frame, and sign-out cleanup', () => {
  beforeEach(() => {
    installChromeMock()
  })

  it('rejects CSS scale, translate, rotate, and zoom properties', () => {
    const cleanStyle: StyleSnapshot = {
      opacity: '1',
      visibility: 'visible',
      display: 'block',
      filter: 'none',
      clipPath: 'none',
      maskImage: 'none',
      webkitMaskImage: 'none',
      mixBlendMode: 'normal',
      transform: 'none',
      scale: 'none',
      translate: 'none',
      rotate: 'none',
      zoom: '1',
      pointerEvents: 'auto',
    }
    expect(isStyleUnredressed(cleanStyle, true)).toBe(true)
    expect(isStyleUnredressed({ ...cleanStyle, scale: '0.5' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, translate: '10px 0px' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, rotate: '15deg' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, zoom: '0.5' })).toBe(false)
  })

  it('flags a top-layer element the page opened after our host until it closes or we raise', () => {
    const doc = new EventTarget() as EventTarget & { fullscreenElement?: Element | null }
    const own = {} as Element
    const overlay = {} as Element
    const open = new Set<Element>()
    const watch = watchTopLayer(doc, own, (el) => open.has(el))
    const toggle = (target: Element, newState: string) => {
      const event = Object.assign(new Event('beforetoggle'), { newState })
      Object.defineProperty(event, 'target', { value: target })
      doc.dispatchEvent(event)
    }

    // Our own raise is never a threat.
    toggle(own, 'open')
    expect(watch.covered()).toBe(false)

    // A pointer-transparent overlay put above us.
    toggle(overlay, 'open')
    open.add(overlay)
    expect(watch.covered()).toBe(true)

    // Closed again: nothing covers.
    open.delete(overlay)
    expect(watch.covered()).toBe(false)

    // Still open, but we raised above it.
    toggle(overlay, 'open')
    open.add(overlay)
    watch.clear()
    expect(watch.covered()).toBe(false)

    // Fullscreen counts too.
    doc.fullscreenElement = overlay
    doc.dispatchEvent(new Event('fullscreenchange'))
    expect(watch.covered()).toBe(true)
  })

  it('mounts passkey consent as a corner frame in the requesting tab', async () => {
    const started = await beginPasskeyCeremony(
      7,
      'https://rp.example.com/login',
      { id: 'req-1', kind: 'get' },
      async () => true
    )
    expect(started).toBe(true)
    expect(createdWindows).toHaveLength(0)
    expect(sentTabMessages).toContainEqual(
      expect.objectContaining({
        tabId: 7,
        message: expect.objectContaining({ type: 'passkey:mount' }),
        opts: { frameId: 0 },
      })
    )
  })

  it('SEC-35: clearAllPending removes passkey:* keys/alarms and cancelAllPasskeyCeremonies answers the tab', async () => {
    await beginPasskeyCeremony(
      9,
      'https://rp.example.com/login',
      { id: 'req-2', kind: 'create' },
      async () => true
    )
    const keysBefore = Array.from(sessionArea.map.keys()).filter((k) =>
      k.startsWith(PASSKEY_PREFIX)
    )
    expect(keysBefore).toHaveLength(1)
    await cancelAllPasskeyCeremonies()
    expect(sessionArea.map.has(keysBefore[0])).toBe(false)
    expect(clearedAlarms).toContain(keysBefore[0])
    expect(
      sentTabMessages.some(
        (m) => m.tabId === 9 && (m.message as { type?: string }).type === 'passkey:answer'
      )
    ).toBe(true)

    await sessionArea.set({ 'pending:5': { at: Date.now() }, 'passkey:stale': { at: Date.now() } })
    await clearAllPending()
    expect(sessionArea.map.has('pending:5')).toBe(false)
    expect(sessionArea.map.has('passkey:stale')).toBe(false)
    expect(clearedAlarms).toContain('pending:5')
    expect(clearedAlarms).toContain('passkey:stale')
  })
})

describe('SEC-31 (extension): post-401 refresh aborts replay on sub change', () => {
  beforeEach(() => {
    installChromeMock()
  })

  it('aborts replay and preserves Account B tokens when sub switches during 401 refresh', async () => {
    const tokenA = makeJwt({ sub: 'user-a' })
    const tokenB = makeJwt({ sub: 'user-b' })
    await saveSettings({ apiUrl: 'https://api.example.com', appUrl: 'https://app.example.com' })
    await saveTokens({ accessToken: tokenA, refreshToken: 'ref-a' })

    const origFetch = globalThis.fetch
    let profileCalls = 0
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/v1/auth/me')) {
        profileCalls++
        if (profileCalls === 1) {
          await saveTokens({ accessToken: tokenB, refreshToken: 'ref-b' })
          return new Response(JSON.stringify({ message: 'unauthorized' }), { status: 401 })
        }
        return new Response(JSON.stringify({ user: { id: 'user-b' } }), { status: 200 })
      }
      if (url.endsWith('/v1/auth/token/refresh')) {
        return new Response(JSON.stringify({ access_token: tokenB, refresh_token: 'ref-b2' }), {
          status: 200,
        })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    try {
      await expect(getProfile()).rejects.toBeInstanceOf(SignedOutError)
      expect(profileCalls).toBe(1)
      expect((localArea.map.get(TOKENS_KEY) as { accessToken?: string })?.accessToken).toBe(tokenB)
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('aborts replay when refresh response yields a different sub', async () => {
    const tokenA = makeJwt({ sub: 'user-a' })
    const tokenB = makeJwt({ sub: 'user-b' })
    await saveSettings({ apiUrl: 'https://api.example.com', appUrl: 'https://app.example.com' })
    await saveTokens({ accessToken: tokenA, refreshToken: 'ref-a' })

    const origFetch = globalThis.fetch
    let profileCalls = 0
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/v1/auth/me')) {
        profileCalls++
        if (profileCalls === 1) {
          return new Response(JSON.stringify({ message: 'unauthorized' }), { status: 401 })
        }
        return new Response(JSON.stringify({ user: { id: 'user-b' } }), { status: 200 })
      }
      if (url.endsWith('/v1/auth/token/refresh')) {
        return new Response(JSON.stringify({ access_token: tokenB, refresh_token: 'ref-b2' }), {
          status: 200,
        })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    try {
      await expect(getProfile()).rejects.toBeInstanceOf(SignedOutError)
      expect(profileCalls).toBe(1)
      expect((localArea.map.get(TOKENS_KEY) as { accessToken?: string })?.accessToken).toBe(tokenB)
    } finally {
      globalThis.fetch = origFetch
    }
  })
})

describe('SEC-34: fetchIcon redirect blocking and expanded private-IP checks', () => {
  it('blocks CGNAT, multicast, IPv4-mapped/compatible, NAT64, discard, and doc IPv6 hosts', () => {
    for (const host of [
      '100.64.0.1',
      '100.127.255.254',
      '224.0.0.1',
      '240.0.0.1',
      '[::ffff:8.8.8.8]',
      '[::127.0.0.1]',
      '[::0a00:0001]',
      '[64:ff9b::1]',
      '[ff02::1]',
      '[100::1]',
      '[2001:db8::1]',
    ]) {
      expect(isPrivateOrLoopbackHost(host)).toBe(true)
    }
  })

  it('uses redirect: manual and refuses 3xx redirects to loopback, metadata, or cross-origin', async () => {
    const origFetch = globalThis.fetch
    const seenUrls: string[] = []
    const seenRedirects: Array<RequestRedirect | undefined> = []

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seenUrls.push(url)
      seenRedirects.push(init?.redirect)
      if (url === 'https://evil.example/favicon.ico') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch

    try {
      const result = await fetchIcon('https://evil.example/login')
      expect(result).toBe('')
      expect(seenRedirects.every((r) => r === 'manual')).toBe(true)
      expect(seenUrls.some((u) => u.includes('169.254.169.254'))).toBe(false)
    } finally {
      globalThis.fetch = origFetch
    }
  })
})

describe('SEC-36: HTTPS enforcement on self-hosted appUrl', () => {
  it('rejects non-loopback http:// appUrl in production ServerFormSchema and safeAppUrl', () => {
    const rejected = ServerFormSchema.safeParse({
      selfHosted: true,
      devMode: false,
      apiUrl: 'https://api.example.com',
      appUrl: 'http://app.example.com',
    })
    expect(rejected.success).toBe(false)
    if (!rejected.success) {
      expect(rejected.error.issues.some((i) => i.path.join('.') === 'appUrl')).toBe(true)
    }

    expect(
      ServerFormSchema.safeParse({
        selfHosted: true,
        devMode: false,
        apiUrl: 'https://api.example.com',
        appUrl: 'https://app.example.com',
      }).success
    ).toBe(true)

    expect(
      ServerFormSchema.safeParse({
        selfHosted: true,
        devMode: false,
        apiUrl: 'http://localhost:8080',
        appUrl: 'http://localhost:3000',
      }).success
    ).toBe(true)

    expect(safeAppUrl('http://app.example.com')).toBeNull()
    expect(safeAppUrl('javascript:alert(1)')).toBeNull()
    expect(safeAppUrl('https://app.example.com/path')).toBe('https://app.example.com')
    expect(safeAppUrl('http://localhost:3000/settings')).toBe('http://localhost:3000')
  })
})
