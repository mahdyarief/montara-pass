// The self-check of brandOf: which issuer names find a provider's logo and site.
// Run: bun packages/shared/src/brands.check.ts

import assert from 'node:assert/strict'

// By address, so Node finds the file without the bundler's resolution.
const { brandOf } = (await import(
  new URL('./brands.ts', import.meta.url).href
)) as typeof import('./brands')

// The whole name, then its first word, case and punctuation aside.
assert.equal(brandOf('Google')?.domain, 'google.com')
assert.ok(brandOf('Google')?.icon)
assert.equal(brandOf('GitHub')?.domain, 'github.com')
assert.equal(brandOf('Zoho Mail')?.domain, 'zoho.com')
assert.equal(brandOf('1Password')?.domain, '1password.com')
assert.equal(brandOf('Amazon Web Services')?.domain, 'aws.amazon.com')
assert.equal(brandOf('Amazon Web Services (Prod)')?.domain, 'aws.amazon.com')
assert.match(String(brandOf('Amazon Web Services (Prod)')?.icon), /\.svg$/)
assert.equal(brandOf('Amazon')?.domain, 'amazon.com')
assert.equal(brandOf('Microsoft')?.domain, 'microsoft.com')
assert.equal(brandOf('Outlook')?.domain, 'outlook.com')
assert.equal(brandOf('Microsoft Outlook')?.domain, 'outlook.com')
assert.match(String(brandOf('Microsoft Outlook')?.icon), /\.svg$/)
assert.equal(brandOf('Microsoft Outlook (Work)')?.domain, 'outlook.com')

// Domain-style issuers match too.
assert.equal(brandOf('gitlab.com')?.domain, 'gitlab.com')
assert.equal(brandOf('Outlook.com')?.domain, 'outlook.com')
assert.equal(brandOf('1password.com')?.domain, '1password.com')
assert.equal(brandOf('Zoho.com')?.domain, 'zoho.com')
assert.equal(brandOf('github.com')?.domain, 'github.com')
assert.equal(brandOf('aws.amazon.com')?.domain, 'aws.amazon.com')
assert.equal(brandOf('microsoft.com')?.domain, 'microsoft.com')

// The seven with a bundled logo; the rest have a site only.
for (const name of ['Google', 'GitHub', 'Zoho', '1Password', 'AWS', 'Microsoft', 'Outlook']) {
  assert.match(String(brandOf(name)?.icon), /\.svg$/, name)
}
assert.equal(brandOf('Slack')?.icon, undefined)

// Object.prototype keys and unknown names return null.
assert.equal(brandOf('Constructor'), null)
assert.equal(brandOf('Constructor Staging'), null)
assert.equal(brandOf('toString'), null)
assert.equal(brandOf('valueOf'), null)
assert.equal(brandOf('Acme Corp'), null)
assert.equal(brandOf(''), null)
assert.equal(brandOf(undefined), null)
assert.equal(brandOf(42), null)

console.log('brands: ok')
