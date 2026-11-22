import type { VaultMaterial } from '@montara-pass/shared/crypto/vault'

import { toBase64 } from '@montara-pass/shared/crypto/encoding'
import { beforeEach, describe, expect, it } from 'bun:test'

import { getProfile, saveSignIn, SignedOutError } from './api'
import { fillLogin, fillNewPassword } from './autofill'
import { fetchIcon, isAllowedIconUrl, isPrivateOrLoopbackHost } from './icon'
import { checkPeerPin, getPeerPin, savePeerPin } from './peer-pins'
import {
  currentTokenSub,
  hasMismatchedVault,
  jwtSub,
  loadVault,
  lockVault,
  storeVault,
  touchVault,
  VAULT_SESSION_KEY,
  type StoredVaultSession,
} from './session'
import { saveSettings, saveTokens, TOKENS_KEY } from './storage'
import {
  isRectStable,
  isRectUnclipped,
  isStyleUnredressed,
  samplePoints,
  type StyleSnapshot,
} from './visibility'

// ---------------------------------------------------------------------------
// Minimal in-memory chrome.* mock for extension storage & alarms
// ---------------------------------------------------------------------------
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
      if (keys === null || keys === undefined) {
        return Object.fromEntries(map.entries())
      }
      const list = Array.isArray(keys) ? keys : [keys]
      const out: Record<string, unknown> = {}
      for (const k of list) {
        if (map.has(k)) out[k] = map.get(k)
      }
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
let createdAlarms: Array<{ name: string; info: unknown }> = []
let clearedAlarms: string[] = []

function installChromeMock() {
  localArea = createStorageArea()
  sessionArea = createStorageArea()
  createdAlarms = []
  clearedAlarms = []

  ;(globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: localArea,
      session: sessionArea,
    },
    alarms: {
      async create(name: string, info: unknown) {
        createdAlarms.push({ name, info })
      },
      async clear(name: string) {
        clearedAlarms.push(name)
        return true
      },
    },
  }
}

// ---------------------------------------------------------------------------
// SEC-03 & SEC-08: autofill origin & opaque-origin checks
// ---------------------------------------------------------------------------
describe('SEC-03 / SEC-08: autofill origin enforcement', () => {
  const origWindow = globalThis.window
  const origDocument = globalThis.document

  beforeEach(() => {
    ;(globalThis as unknown as { window: unknown }).window = origWindow
    ;(globalThis as unknown as { document: unknown }).document = origDocument
  })

  it('aborts fillLogin without touching DOM when window.origin mismatches expectedOrigin', () => {
    let queried = false
    ;(globalThis as unknown as { window: { origin: string } }).window = {
      origin: 'https://evil.example',
    }
    ;(globalThis as unknown as { document: { querySelectorAll: () => never[] } }).document = {
      querySelectorAll: () => {
        queried = true
        return []
      },
    }

    const result = fillLogin('alice', 'secret', 'https://target.example')
    expect(result).toEqual({ username: false, password: false })
    expect(queried).toBe(false)
  })

  it('aborts fillLogin on CSP-sandboxed opaque origin ("null") even if expectedOrigin is "null"', () => {
    let queried = false
    ;(globalThis as unknown as { window: { origin: string } }).window = { origin: 'null' }
    ;(globalThis as unknown as { document: { querySelectorAll: () => never[] } }).document = {
      querySelectorAll: () => {
        queried = true
        return []
      },
    }

    expect(fillLogin('alice', 'secret', 'null')).toEqual({ username: false, password: false })
    expect(fillLogin('alice', 'secret', 'https://target.example')).toEqual({
      username: false,
      password: false,
    })
    expect(fillLogin('alice', 'secret', '')).toEqual({ username: false, password: false })
    expect(queried).toBe(false)
  })

  it('aborts fillNewPassword when window.origin mismatches or is opaque "null"', () => {
    let queried = false
    ;(globalThis as unknown as { document: { querySelectorAll: () => never[] } }).document = {
      querySelectorAll: () => {
        queried = true
        return []
      },
    }

    ;(globalThis as unknown as { window: { origin: string } }).window = {
      origin: 'https://attacker.example',
    }
    expect(fillNewPassword('new-secret', 'https://signup.example')).toBe(0)

    ;(globalThis as unknown as { window: { origin: string } }).window = { origin: 'null' }
    expect(fillNewPassword('new-secret', 'null')).toBe(0)
    expect(fillNewPassword('new-secret', 'https://signup.example')).toBe(0)
    expect(queried).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// SEC-09 & SEC-10: session.ts sub binding, expiresAt enforcement, no passive touch
// ---------------------------------------------------------------------------
describe('SEC-09 / SEC-10: vault session sub binding, expiry, and passive read safety', () => {
  beforeEach(() => {
    installChromeMock()
  })

  let cachedMaterial: VaultMaterial | null = null
  async function sampleMaterial(): Promise<VaultMaterial> {
    if (cachedMaterial) return cachedMaterial
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSA-OAEP',
        modulusLength: 3072,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['encrypt', 'decrypt']
    )
    const [spki, pkcs8] = await Promise.all([
      crypto.subtle.exportKey('spki', pair.publicKey),
      crypto.subtle.exportKey('pkcs8', pair.privateKey),
    ])
    cachedMaterial = {
      vaultKey: toBase64(crypto.getRandomValues(new Uint8Array(32))),
      publicKey: toBase64(new Uint8Array(spki)),
      privateKey: toBase64(new Uint8Array(pkcs8)),
    }
    return cachedMaterial
  }

  it('extracts JWT sub cleanly and rejects malformed tokens', () => {
    expect(jwtSub(makeJwt({ sub: 'user-123' }))).toBe('user-123')
    expect(jwtSub(makeJwt({}))).toBeNull()
    expect(jwtSub('not-a-jwt')).toBeNull()
    expect(jwtSub(null)).toBeNull()
  })

  it('stores { material, expiresAt, sub } and loadVault does NOT passively extend expiry or alarm', async () => {
    const tokenA = makeJwt({ sub: 'user-a' })
    await saveTokens({ accessToken: tokenA, refreshToken: 'r-a' })
    const material = await sampleMaterial()

    await storeVault(material)
    expect(createdAlarms.length).toBe(1)

    const storedBefore = sessionArea.map.get(VAULT_SESSION_KEY) as StoredVaultSession
    expect(storedBefore.sub).toBe('user-a')
    expect(storedBefore.expiresAt).toBeGreaterThan(Date.now())

    // Passive loadVault must return keys WITHOUT creating another alarm or bumping expiresAt.
    const keys = await loadVault()
    expect(keys).not.toBeNull()
    expect(createdAlarms.length).toBe(1)
    const storedAfter = sessionArea.map.get(VAULT_SESSION_KEY) as StoredVaultSession
    expect(storedAfter.expiresAt).toBe(storedBefore.expiresAt)

    // Explicit touchVault DOES extend expiresAt and resets the alarm.
    storedAfter.expiresAt = Date.now() + 1000
    await touchVault()
    expect(createdAlarms.length).toBe(2)
    const storedTouched = sessionArea.map.get(VAULT_SESSION_KEY) as StoredVaultSession
    expect(storedTouched.expiresAt).toBeGreaterThan(Date.now() + 60_000)
  })

  it('locks and returns null when wall-clock expiresAt has passed', async () => {
    const tokenA = makeJwt({ sub: 'user-a' })
    await saveTokens({ accessToken: tokenA, refreshToken: 'r-a' })
    const material = await sampleMaterial()

    await storeVault(material)
    const stored = sessionArea.map.get(VAULT_SESSION_KEY) as StoredVaultSession
    stored.expiresAt = Date.now() - 1

    const keys = await loadVault()
    expect(keys).toBeNull()
    expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(false)
    expect(clearedAlarms).toContain('auto-lock')
  })

  it('locks and returns null when active token sub mismatches stored vault sub or tokens are missing', async () => {
    const tokenA = makeJwt({ sub: 'user-a' })
    const tokenB = makeJwt({ sub: 'user-b' })
    await saveTokens({ accessToken: tokenA, refreshToken: 'r-a' })
    const material = await sampleMaterial()
    await storeVault(material)

    expect(await currentTokenSub()).toBe('user-a')
    expect(await hasMismatchedVault('user-a')).toBe(false)
    expect(await hasMismatchedVault('user-b')).toBe(true)

    // Account B tokens replace Account A tokens -> loadVault must fail closed and lock.
    await saveTokens({ accessToken: tokenB, refreshToken: 'r-b' })
    expect(await loadVault()).toBeNull()
    expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(false)

    // Missing tokens also fail closed.
    await saveTokens({ accessToken: tokenB, refreshToken: 'r-b' })
    await storeVault(material)
    await localArea.remove(TOKENS_KEY)
    expect(await loadVault()).toBeNull()
    expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(false)

    await lockVault()
  })

  it('saveSignIn locks vault on account switch (different sub) while preserving confirmTotp (same sub), and 401 refresh failure locks vault', async () => {
    const tokenA1 = makeJwt({ sub: 'user-a', iat: 1 })
    const tokenA2 = makeJwt({ sub: 'user-a', iat: 2 })
    const tokenB = makeJwt({ sub: 'user-b', iat: 3 })
    const material = await sampleMaterial()

    await saveSignIn({ access_token: tokenA1, refresh_token: 'ref-a1' })
    await storeVault(material)
    expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(true)

    // Same sub token rotation (e.g. confirmTotp) preserves the unlocked vault.
    await saveSignIn({ access_token: tokenA2, refresh_token: 'ref-a2' })
    expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(true)
    expect(await loadVault()).not.toBeNull()

    // Different sub sign-in locks the previous account's vault before storing new tokens.
    await saveSignIn({ access_token: tokenB, refresh_token: 'ref-b' })
    expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(false)
    expect(await loadVault()).toBeNull()

    // 401 / refresh failure clears tokens AND locks the vault.
    await saveSettings({ apiUrl: 'https://api.example.com', appUrl: 'https://app.example.com' })
    await storeVault(material)
    expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(true)
    const origFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'unauthorized' }), {
        status: 401,
      })) as unknown as typeof fetch
    try {
      await expect(getProfile()).rejects.toBeInstanceOf(SignedOutError)
      expect(localArea.map.has(TOKENS_KEY)).toBe(false)
      expect(sessionArea.map.has(VAULT_SESSION_KEY)).toBe(false)
    } finally {
      globalThis.fetch = origFetch
    }
  })
})

// ---------------------------------------------------------------------------
// SEC-06: TOFU peer public key fingerprint pins
// ---------------------------------------------------------------------------
describe('SEC-06: local TOFU peer key pinning', () => {
  beforeEach(() => {
    installChromeMock()
  })

  it('tracks new, matching, and changed peer fingerprints scoped per owner sub', async () => {
    const fp1 = 'AAAA BBBB CCCC DDDD'
    const fp2 = '1111 2222 3333 4444'

    // First encounter is new.
    expect(await checkPeerPin('owner-a', 'peer-1', fp1)).toEqual({
      status: 'new',
      fingerprint: fp1,
    })

    // Saving pins it for owner-a.
    await savePeerPin('owner-a', 'peer-1', fp1)
    expect((await getPeerPin('owner-a', 'peer-1'))?.fingerprint).toBe(fp1)
    expect(await checkPeerPin('owner-a', 'peer-1', fp1)).toEqual({
      status: 'match',
      fingerprint: fp1,
    })

    // Different fingerprint for same peer triggers 'changed' warning with old vs new.
    expect(await checkPeerPin('owner-a', 'peer-1', fp2)).toEqual({
      status: 'changed',
      previousFingerprint: fp1,
      fingerprint: fp2,
    })

    // Pins are strictly isolated per owner sub.
    expect(await checkPeerPin('owner-b', 'peer-1', fp2)).toEqual({
      status: 'new',
      fingerprint: fp2,
    })
  })
})

// ---------------------------------------------------------------------------
// SEC-20: icon.ts same-origin & SSRF / private-IP guard
// ---------------------------------------------------------------------------
describe('SEC-20: icon fetch same-origin and SSRF protection', () => {
  it('identifies loopback, link-local, unspecified, and private IPv4/IPv6 hosts', () => {
    for (const host of [
      'localhost',
      'sub.localhost',
      '127.0.0.1',
      '127.255.0.1',
      '0.0.0.0',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.10',
      '169.254.169.254',
      '[::1]',
      '::1',
      '[fc00::1]',
      '[fd12:3456::1]',
      '[fe80::1]',
      '[::ffff:7f00:1]',
      '[::ffff:169.254.169.254]',
    ]) {
      expect(isPrivateOrLoopbackHost(host)).toBe(true)
    }

    for (const host of ['example.com', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.167.1.1']) {
      expect(isPrivateOrLoopbackHost(host)).toBe(false)
    }
  })

  it('enforces strict same-origin and forbids HTTPS -> HTTP downgrade', () => {
    expect(isAllowedIconUrl('https://example.com/favicon.ico', 'https://example.com/login')).toBe(
      true
    )
    expect(isAllowedIconUrl('https://cdn.example.com/icon.png', 'https://example.com')).toBe(false)
    expect(isAllowedIconUrl('https://evil.example/icon.png', 'https://example.com')).toBe(false)
    expect(isAllowedIconUrl('http://example.com/favicon.ico', 'https://example.com')).toBe(false)
    expect(isAllowedIconUrl('https://example.com:8443/icon.png', 'https://example.com')).toBe(false)
    expect(isAllowedIconUrl('javascript:alert(1)', 'https://example.com')).toBe(false)
  })

  it('blocks private/loopback icon targets from public sites while allowing same-origin localhost', async () => {
    expect(isAllowedIconUrl('http://127.0.0.1:8080/icon.png', 'https://example.com')).toBe(false)
    expect(isAllowedIconUrl('http://169.254.169.254/latest', 'https://example.com')).toBe(false)
    expect(isAllowedIconUrl('http://10.0.0.1/favicon.ico', 'http://10.0.0.1')).toBe(false)
    expect(isAllowedIconUrl('http://192.168.1.1/favicon.ico', 'http://192.168.1.1')).toBe(false)
    expect(isAllowedIconUrl('http://localhost:3000/favicon.ico', 'http://localhost:3000')).toBe(
      true
    )
    expect(isAllowedIconUrl('http://localhost:4000/favicon.ico', 'http://localhost:3000')).toBe(
      false
    )

    // fetchIcon must immediately refuse private-IP site targets without invoking fetch.
    const origFetch = globalThis.fetch
    let fetched = false
    globalThis.fetch = (async () => {
      fetched = true
      return new Response()
    }) as unknown as typeof fetch
    try {
      expect(await fetchIcon('http://169.254.169.254/')).toBe('')
      expect(await fetchIcon('http://192.168.1.1/')).toBe('')
      expect(fetched).toBe(false)
    } finally {
      globalThis.fetch = origFetch
    }
  })
})

// ---------------------------------------------------------------------------
// SEC-11: hardened visibility & rect stability checks
// ---------------------------------------------------------------------------
describe('SEC-11: hardened inline frame visibility guard', () => {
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
    pointerEvents: 'auto',
  }

  it('accepts clean unredressed styles and rejects opacity, clip, mask, blend, transform, visibility', () => {
    expect(isStyleUnredressed(cleanStyle, true)).toBe(true)
    expect(isStyleUnredressed({ ...cleanStyle, opacity: '0.99' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, visibility: 'hidden' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, clipPath: 'inset(10px)' })).toBe(false)
    expect(
      isStyleUnredressed({ ...cleanStyle, maskImage: 'linear-gradient(#000, transparent)' })
    ).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, webkitMaskImage: 'url(#m)' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, mixBlendMode: 'multiply' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, transform: 'scale(0.5)' })).toBe(false)
    expect(isStyleUnredressed({ ...cleanStyle, pointerEvents: 'none' }, true)).toBe(false)
  })

  it('rejects tiny, clipped, or unstable rects', () => {
    const viewport = { width: 1280, height: 800 }
    const good = { left: 100, top: 100, right: 400, bottom: 260, width: 300, height: 160 }
    expect(isRectUnclipped(good, viewport)).toBe(true)
    expect(
      isRectUnclipped({ left: 10, top: 10, right: 60, bottom: 30, width: 50, height: 20 }, viewport)
    ).toBe(false)
    expect(
      isRectUnclipped(
        { left: -200, top: 100, right: 100, bottom: 260, width: 300, height: 160 },
        viewport
      )
    ).toBe(false)

    expect(isRectStable(null, good)).toBe(false)
    expect(isRectStable(good, { ...good, left: good.left + 1 })).toBe(true)
    expect(isRectStable(good, { ...good, top: good.top + 10 })).toBe(false)
    expect(samplePoints(good)).toHaveLength(5)
  })
})
