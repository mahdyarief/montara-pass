import type { ExportEnvelope, VaultExport } from '../vault-export'

import { EXPORT_FORMAT, EXPORT_VERSION, parseExport } from '../vault-export'
import { fromBase64, randomBytes, toBase64, utf8Decode, utf8Encode } from './encoding'
import { DEFAULT_KDF_PARAMS, deriveMasterKey, KDF_SALT_LENGTH } from './kdf'
import { open, seal } from './symmetric'

// An export file is sealed like the vault key: Argon2id stretches the
// passphrase, AES-256-GCM seals the export. The passphrase is not the master
// password and is never stored: without it the file cannot be opened.

export class WrongPassphraseError extends Error {
  constructor() {
    super('The passphrase is incorrect, or the file was changed after it was exported.')
    this.name = 'WrongPassphraseError'
  }
}

/** The export sealed with a key stretched from the passphrase, as saved to disk. */
export async function sealExport(passphrase: string, file: VaultExport): Promise<ExportEnvelope> {
  const salt = randomBytes(KDF_SALT_LENGTH)
  const key = await deriveMasterKey(passphrase, salt, DEFAULT_KDF_PARAMS)
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    kdf: {
      salt: toBase64(salt),
      memory_kib: DEFAULT_KDF_PARAMS.memoryKiB,
      iterations: DEFAULT_KDF_PARAMS.iterations,
      parallelism: DEFAULT_KDF_PARAMS.parallelism,
    },
    data: toBase64(await seal(key, utf8Encode(JSON.stringify(file)))),
  }
}

/** The export inside an envelope (see parseEnvelope), checked field by field. */
export async function openExport(
  passphrase: string,
  envelope: ExportEnvelope
): Promise<VaultExport> {
  const { kdf } = envelope
  const key = await deriveMasterKey(passphrase, fromBase64(kdf.salt), {
    memoryKiB: kdf.memory_kib,
    iterations: kdf.iterations,
    parallelism: kdf.parallelism,
  })
  let plaintext: Uint8Array<ArrayBuffer>
  try {
    plaintext = await open(key, fromBase64(envelope.data))
  } catch {
    throw new WrongPassphraseError()
  }
  return parseExport(utf8Decode(plaintext))
}
