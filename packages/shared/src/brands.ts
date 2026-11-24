import onePassword from './brand-icons/1password.svg'
import aws from './brand-icons/aws.svg'
import github from './brand-icons/github.svg'
import google from './brand-icons/google.svg'
import microsoftOutlook from './brand-icons/microsoft-outlook.svg'
import microsoft from './brand-icons/microsoft.svg'
import zoho from './brand-icons/zoho.svg'

// The providers an authenticator item is most often for. Their site goes in
// the item's Website when a QR code names only the issuer. Some also have a
// logo, bundled so it shows everywhere at once (from thesvg.org, kept in
// brand-icons/). A provider without one gets the site icon the extension
// fetches, as a login does.
//
// The bundler hands each SVG over as a URL, drawn with <img>: their gradients
// and clip paths name ids that would clash if inlined twice on one page. A
// mark that would vanish on a dark surface (GitHub, 1Password, AWS) turns
// white under prefers-color-scheme: dark, as both apps do.

export interface Brand {
  domain: string
  /** The logo's URL, for an <img>. */
  icon?: string
}

const BRAND_ENTRIES: [string, Brand][] = [
  ['1password', { domain: '1password.com', icon: onePassword }],
  ['amazon', { domain: 'amazon.com' }],
  ['amazonwebservices', { domain: 'aws.amazon.com', icon: aws }],
  ['apple', { domain: 'apple.com' }],
  ['aws', { domain: 'aws.amazon.com', icon: aws }],
  ['bitbucket', { domain: 'bitbucket.org' }],
  ['cloudflare', { domain: 'cloudflare.com' }],
  ['digitalocean', { domain: 'digitalocean.com' }],
  ['discord', { domain: 'discord.com' }],
  ['dropbox', { domain: 'dropbox.com' }],
  ['facebook', { domain: 'facebook.com' }],
  ['github', { domain: 'github.com', icon: github }],
  ['gitlab', { domain: 'gitlab.com' }],
  ['google', { domain: 'google.com', icon: google }],
  ['hotmail', { domain: 'outlook.com', icon: microsoftOutlook }],
  ['instagram', { domain: 'instagram.com' }],
  ['linkedin', { domain: 'linkedin.com' }],
  ['microsoft', { domain: 'microsoft.com', icon: microsoft }],
  ['microsoftoutlook', { domain: 'outlook.com', icon: microsoftOutlook }],
  ['outlook', { domain: 'outlook.com', icon: microsoftOutlook }],
  ['paypal', { domain: 'paypal.com' }],
  ['proton', { domain: 'proton.me' }],
  ['slack', { domain: 'slack.com' }],
  ['stripe', { domain: 'stripe.com' }],
  ['twitter', { domain: 'x.com' }],
  ['x', { domain: 'x.com' }],
  ['zoho', { domain: 'zoho.com', icon: zoho }],
]

const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')

const BRANDS = new Map<string, Brand>()
for (const [name, brand] of BRAND_ENTRIES) {
  BRANDS.set(key(name), brand)
  const domainKey = key(brand.domain)
  if (!BRANDS.has(domainKey)) BRANDS.set(domainKey, brand)
}

/**
 * The provider an issuer or item name stands for, or null. "Google", "GitHub",
 * "gitlab.com" and "Zoho Mail" all match: the whole name (or domain) first,
 * known multi-word prefixes next, then its first word.
 */
export function brandOf(name: unknown): Brand | null {
  if (typeof name !== 'string') return null
  const normalized = key(name)
  if (!normalized) return null
  const direct = BRANDS.get(normalized)
  if (direct) return direct
  if (normalized.startsWith('amazonwebservices')) return BRANDS.get('amazonwebservices') ?? null
  if (normalized.startsWith('microsoftoutlook')) return BRANDS.get('microsoftoutlook') ?? null
  return BRANDS.get(key(name.trim().split(/\s+/)[0] ?? '')) ?? null
}
