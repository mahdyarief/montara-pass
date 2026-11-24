// The self-check of the authenticator codes: RFC 6238's own test vectors,
// and what an otpauth:// URI or a bare key is read as.
// Run: bun packages/shared/src/totp.check.ts

import assert from 'node:assert/strict'

// By address, so Node finds the file without the bundler's resolution.
const {
  currentTotpCode,
  formatTotpCode,
  parseOtpauth,
  parseScannedOtpauth,
  totpCode,
  totpRemaining,
} = (await import(new URL('./totp.ts', import.meta.url).href)) as typeof import('./totp')

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function base32(text: string): string {
  let bits = ''
  for (const byte of new TextEncoder().encode(text)) bits += byte.toString(2).padStart(8, '0')
  let out = ''
  for (let i = 0; i < bits.length; i += 5)
    out += ALPHABET[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
  return out
}

// RFC 6238 Appendix B: 8 digits, 30 seconds, one ASCII seed per algorithm.
const SEEDS = {
  SHA1: '12345678901234567890',
  SHA256: '12345678901234567890123456789012',
  SHA512: '1234567890123456789012345678901234567890123456789012345678901234',
} as const

const VECTORS: [number, string, string, string][] = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
]

for (const [seconds, ...codes] of VECTORS) {
  for (const [i, algorithm] of (['SHA1', 'SHA256', 'SHA512'] as const).entries()) {
    const totp = parseOtpauth(
      `otpauth://totp/RFC?secret=${base32(SEEDS[algorithm])}&algorithm=${algorithm}&digits=8`
    )
    assert.ok(totp)
    assert.equal(await totpCode(totp, seconds * 1000), codes[i], `${algorithm} at ${seconds}`)
  }
}

// A Google-style URI: the label names issuer and account, the issuer param wins.
const google = parseOtpauth(
  'otpauth://totp/Google%3Ame%40gmail.com?secret=jbsw y3dp ehpk 3pxp&issuer=Google'
)
assert.ok(google)
assert.equal(google.secret, 'JBSWY3DPEHPK3PXP')
assert.equal(google.issuer, 'Google')
assert.equal(google.account, 'me@gmail.com')
assert.equal(google.algorithm, 'SHA1')
assert.equal(google.digits, 6)
assert.equal(google.period, 30)
// The canonical URI reads back as itself.
assert.deepEqual(parseOtpauth(google.uri), google)

// Spaces and a + in the issuer survive the round trip.
const spaced = parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&issuer=Zoho%20Mail%2BPro')
assert.equal(spaced?.issuer, 'Zoho Mail+Pro')
assert.equal(parseOtpauth(spaced!.uri)?.issuer, 'Zoho Mail+Pro')

// A colon inside the account or the issuer is not the label's separator.
const colons = parseOtpauth('otpauth://totp/user%3Ax?secret=JBSWY3DPEHPK3PXP')
assert.equal(colons?.issuer, 'user', 'an escaped separator, as some apps write it')
const noIssuer = parseOtpauth('otpauth://totp/:user%3Ax?secret=JBSWY3DPEHPK3PXP')
assert.equal(noIssuer?.issuer, '')
assert.equal(noIssuer?.account, 'user:x')
assert.deepEqual(parseOtpauth(noIssuer!.uri), noIssuer)
const colonIssuer = parseOtpauth('otpauth://totp/a%3Ab:me?secret=JBSWY3DPEHPK3PXP')
assert.equal(colonIssuer?.issuer, 'a:b')
assert.equal(colonIssuer?.account, 'me')
assert.deepEqual(parseOtpauth(colonIssuer!.uri), colonIssuer)

// A bare key, as an app that cannot be scanned shows it.
const bare = parseOtpauth(' jbsw-y3dp-ehpk-3pxp== ')
assert.equal(bare?.secret, 'JBSWY3DPEHPK3PXP')
assert.equal(bare?.issuer, '')
assert.equal(bare?.account, '')

// Hyphenated algorithms and empty optional parameters normalize to canonical defaults.
assert.equal(
  parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=SHA-1')?.algorithm,
  'SHA1'
)
assert.equal(
  parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=sha-256')?.algorithm,
  'SHA256'
)
assert.equal(
  parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=SHA-512')?.algorithm,
  'SHA512'
)
const emptyParams = parseOtpauth(
  'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=&digits=&period=&encoder='
)
assert.equal(emptyParams?.algorithm, 'SHA1')
assert.equal(emptyParams?.digits, 6)
assert.equal(emptyParams?.period, 30)

// What is not a TOTP secret.
assert.equal(parseOtpauth(''), null)
assert.equal(parseOtpauth('JBSWY3DP'), null, 'too short')
assert.equal(parseOtpauth('JBSWY3DPEHPK3PX1'), null, 'not base32')
assert.equal(parseOtpauth('otpauth://hotp/a?secret=JBSWY3DPEHPK3PXP&counter=1'), null)
assert.equal(parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&algorithm=MD5'), null)
assert.equal(parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=4'), null)
assert.equal(parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&period=0'), null)
assert.equal(parseOtpauth('otpauth://totp/a?secret=JBSWY3DP+EHPK3PXP'), null, 'literal + in secret')
assert.equal(parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&encoder=steam'), null)
assert.equal(parseOtpauth('otpauth://totp:1234/a?secret=JBSWY3DPEHPK3PXP'), null, 'port rejected')
assert.equal(parseOtpauth('otpauth://user@totp/a?secret=JBSWY3DPEHPK3PXP'), null, 'user rejected')
assert.equal(
  parseOtpauth('otpauth://user:pass@totp/a?secret=JBSWY3DPEHPK3PXP'),
  null,
  'userinfo rejected'
)
assert.equal(parseOtpauth('otpauth://totp/a'), null)
assert.equal(parseOtpauth(42 as unknown as string), null)

// Scanned QR codes require an otpauth:// URI; bare keys are rejected.
assert.equal(
  parseScannedOtpauth('  otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP  ')?.secret,
  'JBSWY3DPEHPK3PXP'
)
assert.equal(parseScannedOtpauth('JBSWY3DPEHPK3PXP'), null)
assert.equal(parseScannedOtpauth('https://example.com'), null)
assert.equal(parseScannedOtpauth(null), null)
assert.equal(parseScannedOtpauth(undefined), null)

// 7-digit codes, non-30s periods, and 64-bit counters >= 2**32 (high 32-bit word non-zero).
const sevenDigit = parseOtpauth('otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=7&period=45')
assert.ok(sevenDigit)
const highCounter = 2 ** 32 + 7
const highCounterNow = highCounter * 45 * 1000
const expectedHighCode = await (async () => {
  const secretBytes = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef])
  const msg = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 7])
  const k = await crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, msg))
  const off = mac[mac.length - 1] & 0x0f
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3]
  return String(bin % 10 ** 7).padStart(7, '0')
})()
assert.equal(await totpCode(sevenDigit, highCounterNow), expectedHighCode)
assert.equal(await totpCode(sevenDigit, highCounterNow), expectedHighCode)
const liveSeven = await currentTotpCode(sevenDigit.uri)
assert.match(String(liveSeven), /^\d{7}$/)
assert.equal(await currentTotpCode('invalid'), undefined)
assert.equal(await currentTotpCode(undefined), undefined)

// The countdown, and how a code reads.
assert.equal(totpRemaining(30, 0), 30)
assert.equal(totpRemaining(30, 29_999), 1)
assert.equal(totpRemaining(30, 30_000), 30)
assert.equal(formatTotpCode('123456'), '123 456')
assert.equal(formatTotpCode('12345678'), '1234 5678')
assert.equal(formatTotpCode(''), '')

console.log('totp: ok')
