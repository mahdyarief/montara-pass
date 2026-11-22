import { importAesKey } from './symmetric'

/** Argon2id parameters, stored next to the salt so they can be raised later. */
export interface KDFParams {
  memoryKiB: number
  iterations: number
  parallelism: number
}

// OWASP's second Argon2id configuration: 64 MiB, 3 passes. The API refuses
// anything below 19 MiB and 2 passes.
export const DEFAULT_KDF_PARAMS: KDFParams = {
  memoryKiB: 65536,
  iterations: 3,
  parallelism: 1,
}

export const KDF_SALT_LENGTH = 16

/**
 * Shared Argon2id parameter bounds enforced before running the KDF.
 * Protects clients against untrusted server key payloads or export envelopes
 * requesting extreme memory or iteration counts that could stall or OOM the tab.
 */
export const KDF_MIN_SALT_LENGTH = 16
export const KDF_MAX_SALT_LENGTH = 64
export const KDF_MIN_MEMORY_KIB = 19456
export const KDF_MAX_MEMORY_KIB = 262144
export const KDF_MIN_ITERATIONS = 2
export const KDF_MAX_ITERATIONS = 20
export const KDF_MIN_PARALLELISM = 1
export const KDF_MAX_PARALLELISM = 16
/** Combined work-factor ceiling: `memoryKiB * iterations <= 262144 * 10`. */
export const KDF_MAX_WORK_FACTOR = KDF_MAX_MEMORY_KIB * 10

const MASTER_KEY_LENGTH = 32

/** Verify salt length, parameter ranges, and combined work factor before running Argon2id. */
export function validateKDFParams(salt: Uint8Array, params: KDFParams): void {
  if (salt.length < KDF_MIN_SALT_LENGTH || salt.length > KDF_MAX_SALT_LENGTH) {
    throw new RangeError(
      `KDF salt length must be between ${KDF_MIN_SALT_LENGTH} and ${KDF_MAX_SALT_LENGTH} bytes.`
    )
  }
  if (
    !Number.isInteger(params.memoryKiB) ||
    params.memoryKiB < KDF_MIN_MEMORY_KIB ||
    params.memoryKiB > KDF_MAX_MEMORY_KIB
  ) {
    throw new RangeError(
      `KDF memoryKiB must be an integer between ${KDF_MIN_MEMORY_KIB} and ${KDF_MAX_MEMORY_KIB}.`
    )
  }
  if (
    !Number.isInteger(params.iterations) ||
    params.iterations < KDF_MIN_ITERATIONS ||
    params.iterations > KDF_MAX_ITERATIONS
  ) {
    throw new RangeError(
      `KDF iterations must be an integer between ${KDF_MIN_ITERATIONS} and ${KDF_MAX_ITERATIONS}.`
    )
  }
  if (
    !Number.isInteger(params.parallelism) ||
    params.parallelism < KDF_MIN_PARALLELISM ||
    params.parallelism > KDF_MAX_PARALLELISM
  ) {
    throw new RangeError(
      `KDF parallelism must be an integer between ${KDF_MIN_PARALLELISM} and ${KDF_MAX_PARALLELISM}.`
    )
  }
  if (params.memoryKiB * params.iterations > KDF_MAX_WORK_FACTOR) {
    throw new RangeError(
      `KDF work factor (memoryKiB * iterations) exceeds maximum allowed (${KDF_MAX_WORK_FACTOR}).`
    )
  }
}

/**
 * Stretch the master password into the master key. This is the slow step
 * (about a second) that makes guessing the password expensive; the master
 * password and the key never leave the browser.
 */
export async function deriveMasterKey(
  masterPassword: string,
  salt: Uint8Array,
  params: KDFParams
): Promise<CryptoKey> {
  validateKDFParams(salt, params)

  // Argon2id is the largest thing a client loads, and only unlocking or
  // setting a master password needs it: fetched then, not with every page.
  const { argon2id } = await import('hash-wasm')
  const raw = await argon2id({
    // Normalized so the same password typed on another keyboard or OS
    // produces the same key.
    password: masterPassword.normalize('NFKC'),
    salt,
    memorySize: params.memoryKiB,
    iterations: params.iterations,
    parallelism: params.parallelism,
    hashLength: MASTER_KEY_LENGTH,
    outputType: 'binary',
  })

  return importAesKey(new Uint8Array(raw))
}
