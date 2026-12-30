import type { Item } from '../../packages/shared/src/api/models/vault'

// Disposable HTTPS server for smoke_headless.py. Cross-check CLI writes with
// the same vault implementation used by the browser.
import { createUserKeys, decryptItem, encryptNewItem } from '../../packages/shared/src/crypto/vault'

const { request, keys } = await createUserKeys('test-master')
const login = await encryptNewItem(
  keys,
  { name: 'Example', username: 'demo', password: 'old' },
  'login'
)
let item = { ...login, favorite: true, type: 'login', role: 'owner', revision: 1 } as Item
const ok = Response.json.bind(Response)
let generation = 0
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  tls: { key: Bun.file(process.argv[2]), cert: Bun.file(process.argv[3]) },
  async fetch(req) {
    const path = new URL(req.url).pathname
    const body = req.method === 'POST' || req.method === 'PUT' ? await req.json() : {}
    const denied = new Response(null, { status: 403 })
    if (path === '/v1/auth/email-password/sign-in' && body.password === 'account') {
      return ok({ totp_token: 'challenge' })
    }
    if (
      path === '/v1/auth/totp/verify' &&
      req.headers.get('X-TOTP-Token') === 'challenge' &&
      body.code === '123456'
    ) {
      return ok({ access_token: 'test-access', refresh_token: 'token-' + generation })
    }
    if (path === '/v1/auth/token/refresh' && body.refresh_token === 'token-' + generation) {
      generation++
      return ok({ access_token: 'test-access', refresh_token: 'token-' + generation })
    }
    if (req.headers.get('Authorization') !== 'Bearer test-access') return denied
    if (path === '/v1/keys') return ok({ data: { ...request, kdf: 'argon2id', user_id: 'test' } })
    if (path === '/v1/auth/sign-out') return ok({})
    if (path === '/v1/items' && req.method === 'GET')
      return ok({ data: [item], metadata: { total: 1 } })
    if (path === '/v1/items' && req.method === 'POST') {
      const created = { ...body, role: 'owner', revision: 1 }
      if ((await decryptItem(keys, created)).password !== 'initial') return denied
      item = created
      return ok({ data: item })
    }
    if (path === '/v1/items/' + item.id) {
      if (req.method === 'PUT') {
        if (body.revision !== item.revision) return denied
        const changed = { ...item, ...body }
        if ((await decryptItem(keys, changed)).password !== 'changed') return denied
        item = changed
      }
      if (req.method === 'DELETE') return new Response(null, { status: 204 })
      return ok({ data: item })
    }
    return denied
  },
})
console.log(server.port)
