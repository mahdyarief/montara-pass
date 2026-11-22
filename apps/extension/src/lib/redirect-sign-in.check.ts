// The self-check of parseRedirectResult and authorizeUrl: what the API's
// callback sends the extension's identity window back with.
// Run: node src/lib/redirect-sign-in.check.ts
import assert from 'node:assert/strict'

const { authorizeUrl, parseRedirectResult } = (await import(
  new URL('./redirect-sign-in.ts', import.meta.url).href
)) as typeof import('./redirect-sign-in')

const back = 'https://abcdefghijklmnop.chromiumapp.org/callback'

// Signed in: the token pair in the fragment.
assert.deepEqual(parseRedirectResult(`${back}#access_token=a.b.c&refresh_token=r%2B1`), {
  kind: 'tokens',
  accessToken: 'a.b.c',
  refreshToken: 'r+1',
})

// TOTP on: the pending token, for the second step.
assert.deepEqual(parseRedirectResult(`${back}?totp=1#totp_token=p-1`), {
  kind: 'totp',
  totpToken: 'p-1',
})

// Refused: the API's reason, the way a person reads it.
const refused = parseRedirectResult(`${back}?error=no-access`)
assert.equal(refused.kind, 'error')
assert.match(refused.kind === 'error' ? refused.message : '', /may not sign in this way/)

// An error wins over anything in the fragment; half a pair, or nothing, is no sign-in.
assert.equal(parseRedirectResult(`${back}?error=x#access_token=a&refresh_token=r`).kind, 'error')
assert.equal(parseRedirectResult(`${back}#access_token=a`).kind, 'error')
assert.equal(parseRedirectResult(back).kind, 'error')
assert.equal(parseRedirectResult('not a url').kind, 'error')

// The authorize URL opens as a page: redirect mode, back to the extension.
const authorize = new URL(authorizeUrl('https://api.example', 'google', back))
assert.equal(
  authorize.origin + authorize.pathname,
  'https://api.example/api/v1/auth/oauth2/authorize/google'
)
assert.equal(authorize.searchParams.get('mode'), 'redirect')
assert.equal(authorize.searchParams.get('redirect_to'), back)

console.log('redirect-sign-in: ok')
