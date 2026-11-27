// Codes of an authenticator item: TOTP (RFC 6238), made here from the secret
// the item keeps. Apart from auth/totp.ts, which is the account's own
// two-step sign-in: there the server checks the code, here the vault makes it.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

const ALGORITHMS = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' } as const

export type TotpAlgorithm = keyof typeof ALGORITHMS

/** A TOTP secret and how its codes are made, read from an otpauth:// URI or a bare key. */
export interface Totp {
  /** The same secret as a canonical otpauth://totp/ URI: what an item keeps. */
  uri: string
  /** Base32, upper case, without spaces or padding. */
  secret: string
  /** Who issued it, e.g. "Google"; '' when the URI names none. */
  issuer: string
  /** The account it is for, e.g. an email address; '' when the URI names none. */
  account: string
  algorithm: TotpAlgorithm
  digits: number
  /** Seconds a code lasts. */
  period: number
}

/** The shortest key taken: 80 bits. Anything shorter is a typo, not a secret. */
const MIN_SECRET_LENGTH = 16

const isAlgorithm = (value: string): value is TotpAlgorithm => value in ALGORITHMS

/**
 * The TOTP an otpauth://totp/ URI or a bare base32 key stands for, or null
 * when it is not one. A bare key takes the defaults every app uses: SHA1,
 * 6 digits, 30 seconds. HOTP is refused: its counter would drift from the
 * site's with nothing to bring it back.
 */
export function parseOtpauth(input: string): Totp | null {
  const value = typeof input === 'string' ? input.trim() : ''
  if (!value) return null
  if (!/^otpauth:/i.test(value)) {
    return totpFrom({
      secret: value,
      issuer: '',
      account: '',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    })
  }

  let url: URL
  let labelIssuer = ''
  let account: string
  try {
    url = new URL(value)
    // The label is "Issuer:account", or the account alone. It is split
    // before decoding, so a colon escaped inside either half stays there.
    // A literal colon wins; some apps escape the separator itself.
    const raw = url.pathname.replace(/^\/+/, '')
    const literal = raw.indexOf(':')
    const escaped = raw.search(/%3A/i)
    const at = literal >= 0 ? literal : escaped
    const width = literal >= 0 ? 1 : 3
    if (at >= 0) labelIssuer = decodeURIComponent(raw.slice(0, at)).trim()
    account = decodeURIComponent(at >= 0 ? raw.slice(at + width) : raw).trim()
  } catch {
    return null
  }
  if (url.host.toLowerCase() !== 'totp' || url.username !== '' || url.password !== '') return null

  for (const part of url.search.slice(1).split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const rawKey = eq >= 0 ? part.slice(0, eq) : part
    let paramName = rawKey
    try {
      paramName = decodeURIComponent(rawKey)
    } catch {
      return null
    }
    if (paramName === 'secret' && eq >= 0 && part.slice(eq + 1).includes('+')) {
      return null
    }
  }

  const params = url.searchParams
  if (params.get('encoder')?.trim()) return null

  const rawAlgorithm = params.get('algorithm')?.trim()
  const algorithm = (rawAlgorithm ? rawAlgorithm.replace(/-/g, '') : 'SHA1').toUpperCase()
  if (!isAlgorithm(algorithm)) return null

  const rawDigits = params.get('digits')?.trim()
  const rawPeriod = params.get('period')?.trim()

  return totpFrom({
    secret: params.get('secret') ?? '',
    issuer: (params.get('issuer') ?? '').trim() || labelIssuer,
    account,
    algorithm,
    digits: rawDigits ? Number(rawDigits) : 6,
    period: rawPeriod ? Number(rawPeriod) : 30,
  })
}

/**
 * Parse a QR code's text as TOTP: only an `otpauth://` link counts, never
 * bare text that happens to look like a base32 key.
 */
export function parseScannedOtpauth(text: string | null | undefined): Totp | null {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  return /^otpauth:\/\//i.test(trimmed) ? parseOtpauth(trimmed) : null
}

function totpFrom(parts: Omit<Totp, 'uri'>): Totp | null {
  const secret = parts.secret.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
  if (secret.length < MIN_SECRET_LENGTH || !/^[A-Z2-7]+$/.test(secret)) return null
  if (!Number.isInteger(parts.digits) || parts.digits < 6 || parts.digits > 8) return null
  if (!Number.isInteger(parts.period) || parts.period < 1 || parts.period > 3600) return null

  const { issuer, account, algorithm, digits, period } = parts
  // Always with its literal separator, so an account with a colon in it
  // is never read back as an issuer.
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
  const query = new URLSearchParams({
    secret,
    ...(issuer ? { issuer } : {}),
    algorithm,
    digits: String(digits),
    period: String(period),
  })
  // A literal + is %2B by now, so every + left is a space.
  const uri = `otpauth://totp/${label}?${query.toString().replace(/\+/g, '%20')}`
  return { uri, secret, issuer, account, algorithm, digits, period }
}

function base32Bytes(secret: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(Math.floor((secret.length * 5) / 8))
  let bits = 0
  let value = 0
  let index = 0
  for (const char of secret) {
    value = (value << 5) | ALPHABET.indexOf(char)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes[index++] = (value >>> bits) & 0xff
      value &= (1 << bits) - 1
    }
  }
  return bytes
}

const MAX_HMAC_KEY_CACHE = 512
const hmacKeyCache = new Map<string, Promise<CryptoKey>>()
const textEncoder = new TextEncoder()
let cacheGeneration = 0

/**
 * Evict every cached TOTP HMAC CryptoKey. Call whenever the vault locks, the
 * user signs out, or the active account subject changes.
 */
export function clearTotpKeyCache(): void {
  cacheGeneration++
  hmacKeyCache.clear()
}

async function cacheKeyFor(secret: string, algorithm: TotpAlgorithm): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(`${algorithm}:${secret}`))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function hmacKeyFor(secret: string, algorithm: TotpAlgorithm): Promise<CryptoKey> {
  const gen = cacheGeneration
  const cacheKey = await cacheKeyFor(secret, algorithm)
  if (gen === cacheGeneration) {
    const cached = hmacKeyCache.get(cacheKey)
    if (cached) {
      hmacKeyCache.delete(cacheKey)
      hmacKeyCache.set(cacheKey, cached)
      return cached
    }
  }
  const pending = crypto.subtle
    .importKey('raw', base32Bytes(secret), { name: 'HMAC', hash: ALGORITHMS[algorithm] }, false, [
      'sign',
    ])
    .catch((error) => {
      if (hmacKeyCache.get(cacheKey) === pending) hmacKeyCache.delete(cacheKey)
      throw error
    })
  if (gen === cacheGeneration) {
    if (hmacKeyCache.size >= MAX_HMAC_KEY_CACHE) {
      const oldest = hmacKeyCache.keys().next().value
      if (oldest !== undefined) hmacKeyCache.delete(oldest)
    }
    hmacKeyCache.set(cacheKey, pending)
  }
  return pending
}

/** The code for the period `now` (ms since the epoch) falls in. */
export async function totpCode(totp: Totp, now = Date.now()): Promise<string> {
  const counter = Math.floor(now / 1000 / totp.period)
  const message = new Uint8Array(8)
  const view = new DataView(message.buffer)
  view.setUint32(0, Math.floor(counter / 2 ** 32))
  view.setUint32(4, counter >>> 0)

  const key = await hmacKeyFor(totp.secret, totp.algorithm)
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
  // Dynamic truncation (RFC 4226 5.3).
  const offset = mac[mac.length - 1] & 0x0f
  const binary =
    ((mac[offset] & 0x7f) << 24) |
    (mac[offset + 1] << 16) |
    (mac[offset + 2] << 8) |
    mac[offset + 3]
  return String(binary % 10 ** totp.digits).padStart(totp.digits, '0')
}

/** Whole seconds left before the code of the period `now` falls in changes. */
export function totpRemaining(period: number, now = Date.now()): number {
  return period - (Math.floor(now / 1000) % period)
}

/** A code as it reads best: 123 456, 1234 5678. */
export function formatTotpCode(code: string): string {
  const half = Math.ceil(code.length / 2)
  return code ? `${code.slice(0, half)} ${code.slice(half)}` : ''
}

/** The code of this moment for an item's otpauth:// URI, or undefined when it holds no TOTP. */
export async function currentTotpCode(uri: string | undefined): Promise<string | undefined> {
  const totp = parseOtpauth(uri ?? '')
  return totp ? totpCode(totp) : undefined
}
