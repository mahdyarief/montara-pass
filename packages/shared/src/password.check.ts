// The self-check of generatePassword's ambiguous option: the characters easy
// to confuse stay out unless they are asked for.
// Run: node packages/shared/src/password.check.ts

import assert from 'node:assert/strict'

// By address, so Node finds the file without the bundler's resolution.
const { generatePassword, halves, passwordBits, passwordStrength } = (await import(
  new URL('./password.ts', import.meta.url).href
)) as typeof import('./password')

const CONFUSED = /[0O1lI]/

// Off, as by default: none of them, however many characters are drawn.
for (let i = 0; i < 200; i++) {
  assert.doesNotMatch(generatePassword({ length: 64 }), CONFUSED)
}

// On: they turn up. 64 characters a draw, 200 draws: never seeing one would
// be all but impossible.
const drawn = Array.from({ length: 200 }, () => generatePassword({ length: 64, ambiguous: true }))
assert.match(drawn.join(''), CONFUSED)

// The reused groups split in two columns of about the same height: each group
// is its rows plus a head.
const group = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i) })) as never[]
const [left, right] = halves([group(3), group(1), group(1), group(1)])
// Heights 4, 2, 2, 2: the left column fills until it passes half of 10.
assert.deepEqual([left.length, right.length], [2, 2])
assert.deepEqual(halves([]), [[], []])

// SEC-25: huge repetitive passwords stay bounded in time and score weak.
const started = performance.now()
assert.equal(passwordStrength('ac'.repeat(32_500)), 'weak')
assert.ok(passwordBits('Ab1!'.repeat(16_000)) < 50)
assert.ok(performance.now() - started < 100, 'passwordBits took too long on 65k repetitive input')

console.log('password.check: ok')
