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

async function get(url: string, siteUrl: string, signal: AbortSignal): Promise<Response | null> {
  if (!isAllowedIconUrl(url, siteUrl)) return null
  try {
    // No cookies and no referrer: the site learns nothing but the request.
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal })
    if (!res.ok) return null
    // Reject cross-origin, scheme-downgrade, or private-IP redirects.
    if (res.url && !isAllowedIconUrl(res.url, siteUrl)) return null
    return res
  } catch {
    return null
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
): Promise<string[]> {
  const res = await get(origin, siteUrl, signal)
  if (!res || !res.headers.get('content-type')?.includes('html')) return []

  try {
    const page = new DOMParser().parseFromString(await res.text(), 'text/html')
    const base = res.url || origin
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
    return urls
  } catch {
    return []
  }
}

/**
 * The icon of a site as a PNG data URL, or '' when it has none that could be
 * read. '' is saved too: it says the site was asked, so it is not asked again.
 *
 * @param hint an icon address already known, such as the tab's own
 */
export async function fetchIcon(siteUrl: string | undefined, hint?: string): Promise<string> {
  const target = parseSiteUrl(siteUrl)
  if (!target) return ''

  // Block private/link-local non-loopback targets outright (SSRF defense).
  if (!isLoopback(target.hostname) && isPrivateOrLoopbackHost(target.hostname)) {
    return ''
  }

  const origin = target.origin
  const signal = AbortSignal.timeout(TIMEOUT_MS)

  const tryAll = async (urls: (string | undefined)[]) => {
    for (const url of urls) {
      if (!isAllowedIconUrl(url, target.href)) continue
      const res = await get(url!, target.href, signal)
      const png = res && (await toPng(await res.blob()))
      if (png) return png
    }
    return ''
  }

  return (
    (await tryAll([hint, `${origin}/favicon.ico`])) ||
    (await tryAll(await linkedIcons(origin, target.href, signal)))
  )
}
