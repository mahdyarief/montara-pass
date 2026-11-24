// The self-check of the export file: what buildExport writes, parseExport
// reads back, and what it refuses.
// Run: node packages/shared/src/vault-export.check.ts

import assert from 'node:assert/strict'

import type { VaultItem } from './types/vault'

// By address, so Node finds the file without the bundler's resolution.
const { buildExport, exportFileName, parseEnvelope, parseExport } = (await import(
  new URL('./vault-export.ts', import.meta.url).href
)) as typeof import('./vault-export')

const item = (rest: Partial<VaultItem>): VaultItem =>
  ({
    id: 'i',
    type: 'login',
    folder_id: null,
    favorite: false,
    secret: { name: 'Mail', username: 'aji', password: 'p4ss' },
    ...rest,
  }) as VaultItem

const now = new Date('2026-11-20T08:00:00Z')
const folders = [
  { id: 'f1', name: 'Work' },
  { id: 'f2', name: 'Empty' },
]
const file = buildExport(
  [
    item({ folder_id: 'f1', favorite: true }),
    item({ type: 'card', secret: { name: 'Visa', card: { number: '4111111111111111' } } }),
    // Could not be decrypted: left out.
    item({ secret: null }),
    // A folder the list does not have: exported unfiled.
    item({ folder_id: 'gone', secret: { name: 'Note', notes: 'hi', visible: false } }),
    item({
      type: 'authenticator',
      folder_id: 'f1',
      secret: {
        name: 'GitHub',
        username: 'aji',
        totp: 'otpauth://totp/GitHub:aji?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30',
        url: 'https://github.com',
      },
    }),
  ],
  folders,
  now
)

assert.equal(file.exported_at, '2026-11-20T08:00:00.000Z')
assert.deepEqual(file.folders, ['Work', 'Empty'])
assert.equal(file.items.length, 4)
assert.deepEqual(file.items[0], {
  type: 'login',
  folder: 'Work',
  favorite: true,
  secret: { name: 'Mail', username: 'aji', password: 'p4ss' },
})
assert.equal(file.items[2].folder, null)
assert.equal(file.items[3].type, 'authenticator')
assert.equal(
  file.items[3].secret.totp,
  'otpauth://totp/GitHub:aji?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30'
)
assert.equal(exportFileName(now), 'montara-pass-export-2026-11-20.json')

// What is written reads back the same.
assert.deepEqual(parseExport(JSON.stringify(file)), file)

// Missing folder and favorite default; fields an item does not have are dropped.
const minimal = parseExport(
  JSON.stringify({
    format: 'montara-pass',
    version: 1,
    items: [{ type: 'secure_note', secret: { name: 'N', notes: 'x', evil: '<script>' } }],
  })
)
assert.deepEqual(minimal.folders, [])
assert.deepEqual(minimal.items[0], {
  type: 'secure_note',
  folder: null,
  favorite: false,
  secret: { name: 'N', notes: 'x' },
})

// A blank folder is no folder; names are trimmed alike in both places.
const folded = parseExport(
  JSON.stringify({
    format: 'montara-pass',
    version: 1,
    folders: ['Work ', '  '],
    items: [
      { type: 'login', folder: '', secret: { name: 'A' } },
      { type: 'login', folder: ' Work', secret: { name: 'B' } },
    ],
  })
)
assert.deepEqual(folded.folders, ['Work'])
assert.deepEqual(
  folded.items.map((i) => i.folder),
  [null, 'Work']
)

const refuses = (raw: string, pattern: RegExp) => assert.throws(() => parseExport(raw), pattern)
const base = { format: 'montara-pass', version: 1 }
refuses('not json', /not JSON/)
refuses(JSON.stringify({ ...base, format: 'bitwarden', items: [] }), /at format/)
refuses(JSON.stringify({ ...base, version: 2, items: [] }), /at version/)
refuses(
  JSON.stringify({ ...base, items: [{ type: 'bank', secret: { name: 'x' } }] }),
  /items\.0\.type/
)
refuses(JSON.stringify({ ...base, items: [{ type: 'login', secret: { name: '  ' } }] }), /name/)
refuses(
  JSON.stringify({ ...base, items: [{ type: 'login', secret: { name: 'x', password: 42 } }] }),
  /items\.0\.secret\.password/
)
refuses(
  JSON.stringify({
    ...base,
    items: [{ type: 'authenticator', secret: { name: 'GH', totp: 123 } }],
  }),
  /items\.0\.secret\.totp/
)

refuses(
  JSON.stringify({ ...base, folders: ['x'.repeat(101)], items: [] }),
  /at folders\.0.*100 characters/
)

// The envelope on disk: sealed data and bounded Argon2id parameters.
const envelope = {
  format: 'montara-pass',
  version: 1,
  kdf: { salt: 'MDEyMzQ1Njc4OWFiY2RlZg==', memory_kib: 65536, iterations: 3, parallelism: 1 },
  data: 'AAAA',
}
assert.deepEqual(parseEnvelope(JSON.stringify(envelope)), envelope)
const kdf = (rest: object) => JSON.stringify({ ...envelope, kdf: { ...envelope.kdf, ...rest } })
assert.throws(() => parseEnvelope(kdf({ memory_kib: 4 * 1024 * 1024 })), /at kdf\.memory_kib/)
assert.throws(() => parseEnvelope(kdf({ memory_kib: 262145 })), /at kdf\.memory_kib/)
assert.throws(() => parseEnvelope(kdf({ iterations: 1 })), /at kdf\.iterations/)
assert.throws(() => parseEnvelope(kdf({ iterations: 21 })), /at kdf\.iterations/)
assert.throws(() => parseEnvelope(kdf({ parallelism: 17 })), /at kdf\.parallelism/)
assert.throws(() => parseEnvelope(kdf({ memory_kib: 262144, iterations: 11 })), /at kdf/)
assert.throws(() => parseEnvelope(kdf({ salt: 'not base64!' })), /at kdf\.salt/)
assert.throws(() => parseEnvelope(kdf({ salt: 'c2FsdA==' })), /at kdf\.salt/)
assert.throws(() => parseEnvelope(kdf({ salt: 'A'.repeat(92) })), /at kdf\.salt/)
// A plain export is not an envelope.
assert.throws(() => parseEnvelope(JSON.stringify(file)), /at kdf/)

console.log('vault-export: ok')
