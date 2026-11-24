import type { ItemSecret } from '@montara-pass/shared/crypto/vault'
import type { VaultItem } from '@montara-pass/shared/types/vault'

import { brandOf } from '@montara-pass/shared/brands'

import { hostOf, isLoopback } from './origin'

// A login keeps the icon of its site inside its encrypted content, so every
// client can show it without asking anyone. The icon is fetched here, once,
// when the login is saved: only an extension page may read another site.

/** Drawn at this size, then smaller if the PNG comes out too heavy. */
const SIZES = [64, 32]
/** Characters of data URL; an item's whole content is capped at 64 KiB. */
const MAX_LENGTH = 24_000
/** For the whole search, so a dead site does not hold up a save. */
const TIMEOUT_MS = 5000

function isPrivateOrLoopbackIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets
  if (a === 0) return true // 0.0.0.0/8
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 10) return true // 10.0.0.0/8 RFC 1918
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 RFC 1918
  if (a === 192 && b === 168) return true // 192.168.0.0/16 RFC 1918
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local / metadata
  return false
}

/**
 * Whether a hostname points to loopback, link-local, unspecified, or RFC 1918 /
 * ULA private IP space (including IPv4-mapped IPv6 forms).
 */
export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const raw = hostname.trim().toLowerCase()
  if (!raw) return true
  if (isLoopback(raw)) return true

  const bare = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw
  if (bare === 'localhost' || bare.endsWith('.localhost') || bare === '::1' || bare === '::') {
    return true
  }

  // Dotted-quad IPv4 (WHATWG URL normalizes decimal/hex/octal IPv4 to this form).
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare)
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number)
    if (octets.every((n) => n >= 0 && n <= 255)) {
      return isPrivateOrLoopbackIpv4(octets as [number, number, number, number])
    }
  }

  // IPv6 checks (canonical WHATWG URL form).
  if (bare.includes(':')) {
    // IPv4-mapped IPv6: ::ffff:7f00:1 or ::ffff:127.0.0.1
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(bare)
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16)
      const lo = parseInt(mappedHex[2], 16)
      return isPrivateOrLoopbackIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff])
    }
    const mappedDot = /^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare)
    if (mappedDot) {
      const octets = mappedDot.slice(1).map(Number)
      if (octets.every((n) => n >= 0 && n <= 255)) {
        return isPrivateOrLoopbackIpv4(octets as [number, number, number, number])
      }
    }

    const firstHextet = bare.split(':')[0]
    if (firstHextet) {
      const value = parseInt(firstHextet, 16)
      if (!Number.isNaN(value)) {
        // fc00::/7 (Unique Local Addresses: fc00–fdff)
        if (value >= 0xfc00 && value <= 0xfdff) return true
        // fe80::/10 (Link-Local: fe80–febf)
        if (value >= 0xfe80 && value <= 0xfebf) return true
      }
    }
  }

  return false
}

function parseSiteUrl(siteUrl: string | undefined): URL | null {
  if (!hostOf(siteUrl)) return null
  try {
    const parsed = new URL(siteUrl!.includes('://') ? siteUrl! : `https://${siteUrl}`)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Whether `candidateUrl` may be fetched as an icon for `siteUrl`:
 * - both must be valid http(s) URLs,
 * - strictly same-origin with `siteUrl` (which also prevents HTTPS -> HTTP downgrade),
 * - blocks loopback, link-local, and private-IP hosts whenever `siteUrl` itself is not loopback.
 */
export function isAllowedIconUrl(
  candidateUrl: string | undefined,
  siteUrl: string | undefined
): boolean {
  const target = parseSiteUrl(siteUrl)
  if (!target || !candidateUrl) return false

  let candidate: URL
  try {
    candidate = new URL(candidateUrl)
  } catch {
    return false
  }

  if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') return false
  if (target.protocol === 'https:' && candidate.protocol !== 'https:') return false
  if (candidate.origin !== target.origin) return false

  if (!isLoopback(target.hostname) && isPrivateOrLoopbackHost(candidate.hostname)) {
    return false
  }

  return true
}

/**
 * Whether an item's favicon should be fetched and saved: only owned items
 * with an http(s) site URL and no recorded icon yet, skipping authenticators
 * whose name already maps to a bundled brand logo (matching itemTileVisual).
 */
export function shouldFetchItemIcon(
  type: VaultItem['type'],
  secret: ItemSecret | null | undefined,
  role?: VaultItem['role']
): boolean {
  const hasSite = type === 'login' || type === 'passkey' || type === 'authenticator'
  if (!hasSite) return false
  if (role !== undefined && role !== 'owner') return false
  if (!secret || secret.icon !== undefined || !hostOf(secret.url)) return false
  if (type === 'authenticator' && brandOf(secret.name)?.icon) return false
  return true
}

type FetchResult = { status: 'ok'; response: Response } | { status: 'miss' } | { status: 'error' }

function mergeSignals(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (!callerSignal) return timeout
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([timeout, callerSignal])
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (callerSignal.aborted || timeout.aborted) {
    controller.abort()
    return controller.signal
  }
  callerSignal.addEventListener('abort', abort, { once: true })
  timeout.addEventListener('abort', abort, { once: true })
  return controller.signal
}

async function get(url: string, siteUrl: string, signal: AbortSignal): Promise<FetchResult> {
  if (!isAllowedIconUrl(url, siteUrl)) return { status: 'miss' }
  try {
    // No cookies and no referrer: the site learns nothing but the request.
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal })
    // Reject cross-origin, scheme-downgrade, or private-IP redirects.
    if (res.url && !isAllowedIconUrl(res.url, siteUrl)) return { status: 'miss' }
    if (!res.ok) return { status: res.status >= 500 ? 'error' : 'miss' }
    return { status: 'ok', response: res }
  } catch {
    return { status: 'error' }
  }
}

/** The image redrawn as a small PNG, which also drops anything it carried. */
async function toPng(blob: Blob): Promise<string | null> {
  const src = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    // Some servers answer a missing icon with a 1×1 image.
    if (img.naturalWidth <= 1) return null

    for (const size of SIZES) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      canvas.getContext('2d')!.drawImage(img, 0, 0, size, size)
      const png = canvas.toDataURL('image/png')
      if (png.length <= MAX_LENGTH) return png
    }
    return null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(src)
  }
}

/** The icons a page names in its head, largest claim first. */
async function linkedIcons(
  origin: string,
  siteUrl: string,
  signal: AbortSignal
): Promise<{ urls: string[]; responded: boolean }> {
  const result = await get(origin, siteUrl, signal)
  if (result.status === 'error') return { urls: [], responded: false }
  if (result.status === 'miss') return { urls: [], responded: true }
  if (!result.response.headers.get('content-type')?.includes('html')) {
    return { urls: [], responded: true }
  }

  try {
    const page = new DOMParser().parseFromString(await result.response.text(), 'text/html')
    const base = result.response.url || origin
    const urls: string[] = []
    for (const link of Array.from(
      page.querySelectorAll<HTMLLinkElement>('link[rel~="icon" i][href]')
    ).sort((a, b) => (parseInt(b.sizes.value) || 0) - (parseInt(a.sizes.value) || 0))) {
      const href = link.getAttribute('href')
      if (!href) continue
      try {
        const resolved = new URL(href, base).href
        if (isAllowedIconUrl(resolved, siteUrl)) urls.push(resolved)
      } catch {
        // Ignore malformed hrefs.
      }
    }
    return { urls, responded: true }
  } catch {
    return { urls: [], responded: false }
  }
}

/**
 * The icon of a site as a PNG data URL, '' when an HTTP response confirmed no
 * usable icon exists, or undefined when requests failed (network error,
 * timeout/abort, or ungranted MV3 host permission) so callers can retry later.
 *
 * @param hint an icon address already known, such as the tab's own
 */
export async function fetchIcon(
  siteUrl: string | undefined,
  hint?: string,
  callerSignal?: AbortSignal
): Promise<string | undefined> {
  const target = parseSiteUrl(siteUrl)
  if (!target) return ''

  // Block private/link-local non-loopback targets outright (SSRF defense).
  if (!isLoopback(target.hostname) && isPrivateOrLoopbackHost(target.hostname)) {
    return ''
  }

  if (callerSignal?.aborted) return undefined

  const origin = target.origin
  const signal = mergeSignals(TIMEOUT_MS, callerSignal)
  let hadHttpMiss = false

  const tryAll = async (urls: (string | undefined)[]) => {
    for (const url of urls) {
      if (signal.aborted) return ''
      if (!isAllowedIconUrl(url, target.href)) continue
      const result = await get(url!, target.href, signal)
      if (result.status === 'miss') {
        hadHttpMiss = true
        continue
      }
      if (result.status === 'error') continue
      try {
        const png = await toPng(await result.response.blob())
        if (png) return png
        if (!signal.aborted) hadHttpMiss = true
      } catch {
        // Reading the body failed (e.g. network drop or abort).
      }
    }
    return ''
  }

  const direct = await tryAll([hint, `${origin}/favicon.ico`])
  if (direct) return direct
  if (signal.aborted) return undefined

  const { urls: linked, responded } = await linkedIcons(origin, target.href, signal)
  if (responded) hadHttpMiss = true
  const fromHtml = await tryAll(linked)
  if (fromHtml) return fromHtml
  if (signal.aborted) return undefined

  return hadHttpMiss ? '' : undefined
}
