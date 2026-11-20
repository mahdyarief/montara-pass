/** Up to two letters for an avatar: the first of each of the first two words. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return (
    parts
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('') || '?'
  )
}

/**
 * Capitalize first letter of each word in a string
 * @param str - String to capitalize
 * @returns Capitalized string
 */
export function capitalizeFirstLetter(str: string): string {
  const specialCharsRegex = /[-`~!@#$%^&*_|=?;:'",<>]/gi

  return str
    .replace(specialCharsRegex, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
}

/**
 * A browser and a system named from a User-Agent, such as "Chrome on macOS",
 * or '' when neither is recognised.
 */
// ponytail: a handful of patterns, newest browsers first; Edge and Opera say
// Chrome too, so they come before it. Swap for a parser if the names matter.
export function deviceName(userAgent: string | null): string {
  const ua = userAgent ?? ''
  const browser = (
    [
      [/Edg(iOS|A)?\//, 'Edge'],
      [/OPR\//, 'Opera'],
      [/Firefox\/|FxiOS\//, 'Firefox'],
      [/Chrome\/|CriOS\//, 'Chrome'],
      [/Safari\//, 'Safari'],
    ] as const
  ).find(([pattern]) => pattern.test(ua))?.[1]
  const system = (
    [
      [/Android/, 'Android'],
      [/iPhone|iPad/, 'iOS'],
      [/Windows/, 'Windows'],
      [/Mac OS X|Macintosh/, 'macOS'],
      [/Linux/, 'Linux'],
    ] as const
  ).find(([pattern]) => pattern.test(ua))?.[1]
  return [browser, system].filter(Boolean).join(' on ')
}

/**
 * An IP's family, and whether it is on this machine or a private network:
 * "IPv4 · local", "IPv6", ...
 */
// ponytail: prefix checks for the common private ranges; a CIDR parser if the
// label has to be exact for every reserved block.
export function ipKind(ip: string): string {
  const v6 = ip.includes(':')
  const local = v6
    ? /^(::1$|f[cd]|fe80:)/i.test(ip)
    : /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
  return `${v6 ? 'IPv6' : 'IPv4'}${local ? ' · local' : ''}`
}

/**
 * A plan's name without the product's: "Montara Pass Pro Monthly" reads
 * "Pro Monthly". A name that does not start with it is kept whole.
 */
export function shortPlanName(name: string): string {
  return name.replace(/^Montara Pass\s+/i, '') || name
}
