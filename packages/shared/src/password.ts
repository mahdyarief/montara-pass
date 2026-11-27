import type { VaultItem } from './types/vault'

// Generating passwords and judging the ones in the vault. Everything here
// runs on decrypted content in the client; nothing is sent anywhere. The
// extension uses this file too.

export interface PasswordOptions {
  length: number
  uppercase: boolean
  lowercase: boolean
  digits: boolean
  symbols: boolean
  /** Lets in the characters easy to confuse: 0 and O, 1, l and I. */
  ambiguous: boolean
}

export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 64

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = {
  length: 25,
  uppercase: true,
  lowercase: true,
  digits: true,
  symbols: true,
  ambiguous: false,
}

/** Characters that are easy to confuse (0/O, 1/l/I) are left out... */
const SETS = {
  uppercase: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  lowercase: 'abcdefghijkmnopqrstuvwxyz',
  digits: '23456789',
  symbols: '!@#$%^&*-_=+',
} as const

/** ...unless they are asked for. */
const AMBIGUOUS = { uppercase: 'IO', lowercase: 'l', digits: '01', symbols: '' } as const

function draw(charset: string, length: number): string {
  // Bytes that would bias the choice are thrown away, not wrapped.
  const limit = 256 - (256 % charset.length)
  let password = ''

  while (password.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && password.length < length) password += charset[byte % charset.length]
    }
  }
  return password
}

/**
 * A random password with at least one character of every kind asked for.
 * With no kind chosen it falls back to lowercase letters.
 */
export function generatePassword(options: Partial<PasswordOptions> = {}): string {
  const wanted = { ...DEFAULT_PASSWORD_OPTIONS, ...options }
  const chosen = (Object.keys(SETS) as (keyof typeof SETS)[]).filter((kind) => wanted[kind])
  const sets = (chosen.length > 0 ? chosen : (['lowercase'] as const)).map(
    (kind) => SETS[kind] + (wanted.ambiguous ? AMBIGUOUS[kind] : '')
  )
  const length = Math.min(Math.max(Math.floor(wanted.length), sets.length), MAX_PASSWORD_LENGTH)

  // Drawn again until every kind is there: any other way of forcing one in
  // would make some passwords more likely than others.
  for (;;) {
    const password = draw(sets.join(''), length)
    if (sets.every((set) => [...password].some((char) => set.includes(char)))) return password
  }
}

export type PasswordStrength = 'weak' | 'fair' | 'strong'

const MAX_BITS_SAMPLE = 256
const MAX_BITS_PERIOD = 64

/**
 * A rough strength from length and variety: the bits a guesser would need if
 * the characters were random, not counting repeats and runs like "aaa" or
 * "1234", nor a block said over again like "Pa55!Pa55!Pa55!". Rounded to a
 * whole number.
 */
// ponytail: no dictionary, so "Summer2024!" passes as fair. zxcvbn would
// catch words, names and dates, at the cost of a few hundred kB in both apps.
export function passwordBits(password: string): number {
  if (typeof password !== 'string' || !password) return 0

  // Bound the inspected prefix and repeat period so huge repetitive inputs
  // (up to maxItemDataLen = 65536 bytes) stay O(1) instead of O(n^2).
  const sample = password.slice(0, MAX_BITS_SAMPLE)

  const pool =
    (/[a-z]/.test(sample) ? 26 : 0) +
    (/[A-Z]/.test(sample) ? 26 : 0) +
    (/\d/.test(sample) ? 10 : 0) +
    (/[^a-zA-Z\d]/.test(sample) ? 33 : 0)

  // The characters that add something, when a character that only repeats
  // the one `period` places before it does not. Period 0 is no repeat at all.
  const counted = (period: number) => {
    let count = 0
    for (let i = 0; i < sample.length; i++) {
      const step = i > 0 ? sample.charCodeAt(i) - sample.charCodeAt(i - 1) : NaN
      const repeats = period > 0 && i >= period && sample[i] === sample[i - period]
      // The same character again (0), or the next one in a run like abc or 321 (±1).
      const inSequence = Math.abs(step) <= 1
      if (!repeats && !inSequence) count++
    }
    return count
  }

  // A period counts only when at least half of what follows the first block
  // repeats it: a random password has stray matches at some distance too.
  let fewest = counted(0)
  const maxPeriod = Math.min(Math.floor(sample.length / 2), MAX_BITS_PERIOD)
  for (let period = 2; period <= maxPeriod && fewest > 1; period++) {
    let matches = 0
    for (let i = period; i < sample.length; i++) {
      if (sample[i] === sample[i - period]) matches++
    }
    if (matches * 2 >= sample.length - period) {
      fewest = Math.min(fewest, counted(period))
      if (fewest <= 1) break
    }
  }

  return Math.round(fewest * Math.log2(pool || 1))
}

/** The bits at which a password stops being weak, and at which it is strong. */
export const FAIR_BITS = 50
export const STRONG_BITS = 80

export function passwordStrength(password: string): PasswordStrength {
  const bits = passwordBits(password)
  if (bits < FAIR_BITS) return 'weak'
  if (bits < STRONG_BITS) return 'fair'
  return 'strong'
}

/** What a character is, so a password can be shown with its kinds told apart. */
export function characterKind(char: string): 'letter' | 'digit' | 'symbol' {
  if (typeof char !== 'string') return 'symbol'
  if (/\d/.test(char)) return 'digit'
  if (/[a-zA-Z]/.test(char)) return 'letter'
  return 'symbol'
}

export interface PasswordHealth {
  /** Logins that have a password and could be read. */
  checked: number
  weak: VaultItem[]
  /** Logins sharing one password, a group per password, largest first. */
  reused: VaultItem[][]
}

/** Which logins have a weak password, and which share one. */
export function passwordHealth(items: VaultItem[]): PasswordHealth {
  const logins = items.filter(
    (item) =>
      item.type === 'login' && typeof item.secret?.password === 'string' && item.secret.password
  )
  const byPassword = new Map<string, VaultItem[]>()
  for (const item of logins) {
    const password = item.secret!.password!
    byPassword.set(password, [...(byPassword.get(password) ?? []), item])
  }

  return {
    checked: logins.length,
    weak: logins.filter((item) => passwordStrength(item.secret!.password!) === 'weak'),
    reused: [...byPassword.values()]
      .filter((group) => group.length > 1)
      .sort((a, b) => b.length - a.length),
  }
}

/**
 * The reused-password groups split in two columns, each about as tall as the
 * other: a group counts its rows plus one for its head.
 */
export function halves(groups: VaultItem[][]): [VaultItem[][], VaultItem[][]] {
  const halfway = groups.reduce((sum, group) => sum + group.length + 1, 0) / 2
  const left: VaultItem[][] = []
  let rows = 0
  for (const group of groups) {
    if (rows >= halfway) break
    left.push(group)
    rows += group.length + 1
  }
  return [left, groups.slice(left.length)]
}

/** How a strength is named, and how many of the four bars it fills. */
export const STRENGTH = {
  weak: { label: 'Weak', bars: 1 },
  fair: { label: 'Fair', bars: 3 },
  strong: { label: 'Strong', bars: 4 },
} as const satisfies Record<PasswordStrength, { label: string; bars: number }>

/** However long a new password, its characters are all on their way in by now. */
export const DRAW_MS = 280
/** The longest one character of a new password waits for the one before it. */
export const DRAW_STEP_MS = 14
