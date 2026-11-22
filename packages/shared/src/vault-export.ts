import z from 'zod'

import type { ItemSecret } from './crypto/vault'
import type { VaultFolder, VaultItem } from './types/vault'

// The file a vault is exported to and imported from, the same in the web app
// and the extension. On disk it is an envelope: the export below, sealed with
// a key stretched from a passphrase the user picks (crypto/export.ts). Self-
// contained (zod and type imports only), so its check runs in Node
// (vault-export.check.ts).

export const EXPORT_FORMAT = 'montara-pass'
export const EXPORT_VERSION = 1

const text = z.string()

/** A folder name as the folder form takes it; blank is no folder. */
const folderName = text.trim().max(100, 'A folder name must be at most 100 characters.')

const ExportItemSchema = z.object({
  // The API's own list (internal/dtos/vault.go itemTypePattern).
  type: z.enum(['login', 'passkey', 'secure_note', 'card', 'identity', 'contact']),
  folder: folderName
    .transform((name) => name || null)
    .nullable()
    .default(null),
  favorite: z.boolean().default(false),
  // Unknown fields are dropped: only what an item holds is kept.
  secret: z.object({
    name: text.refine((name) => name.trim() !== '', 'The name is required.'),
    username: text.optional(),
    password: text.optional(),
    url: text.optional(),
    notes: text.optional(),
    icon: text.optional(),
    visible: z.boolean().optional(),
    passkey: z
      .object({ credentialId: text, rpId: text, userHandle: text, privateKey: text })
      .optional(),
    contact: z.record(text, text).optional(),
    card: z.record(text, text).optional(),
  }),
})

const ExportSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exported_at: text.optional(),
  /** Every folder, the empty ones too. */
  folders: z
    .array(folderName)
    .default([])
    .transform((names) => names.filter(Boolean)),
  items: z.array(ExportItemSchema),
})

export type ExportItem = Omit<z.output<typeof ExportItemSchema>, 'secret'> & {
  secret: ItemSecret
}

export type VaultExport = Omit<z.output<typeof ExportSchema>, 'items'> & { items: ExportItem[] }

const base64 = text
  .min(4, 'Must be base64.')
  .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/, 'Must be base64.')

/**
 * The file as saved: the Argon2id parameters and salt the passphrase is
 * stretched with, and the sealed export. The parameters are bounded: a file
 * that asked for 4 GB of memory would stall the browser that opens it.
 */
const EnvelopeSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  kdf: z.object({
    salt: base64,
    memory_kib: z
      .number()
      .int()
      .min(19456)
      .max(1024 * 1024),
    iterations: z.number().int().min(2).max(100),
    parallelism: z.number().int().min(1).max(64),
  }),
  data: base64,
})

export type ExportEnvelope = z.output<typeof EnvelopeSchema>

/** Parse JSON, or throw an Error a person can act on. */
function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('The file is not JSON. Choose a Montara Pass export file.')
  }
}

/** The first problem zod found, as one sentence. */
function issueOf(error: z.ZodError) {
  const issue = error.issues[0]
  const where = issue.path.length ? ` (at ${issue.path.join('.')})` : ''
  return `The file is not a Montara Pass export${where}: ${issue.message}`
}

/** An export file as read from disk, before the passphrase opens it. */
export function parseEnvelope(raw: string): ExportEnvelope {
  const result = EnvelopeSchema.safeParse(parseJson(raw))
  if (!result.success) throw new Error(issueOf(result.error))
  return result.data
}

/** The vault as an export file: its items that could be read, and its folders by name. */
export function buildExport(
  items: readonly VaultItem[],
  folders: readonly Pick<VaultFolder, 'id' | 'name'>[],
  now = new Date()
): VaultExport {
  const names = new Map(folders.map((folder) => [folder.id, folder.name]))
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: now.toISOString(),
    folders: folders.map((folder) => folder.name),
    items: items.flatMap((item) =>
      item.secret
        ? [
            {
              type: item.type as ExportItem['type'],
              folder: (item.folder_id && names.get(item.folder_id)) || null,
              favorite: item.favorite,
              secret: item.secret,
            },
          ]
        : []
    ),
  }
}

/** The name an export file is saved under: `montara-pass-export-2026-11-20.json`. */
export const exportFileName = (now = new Date()) =>
  `${EXPORT_FORMAT}-export-${now.toISOString().slice(0, 10)}.json`

/**
 * An opened export read back, checked field by field: the passphrase proves
 * who sealed it, not that its content is sound, and it may have been made by
 * something else. Throws an Error that says what is wrong.
 */
export function parseExport(raw: string): VaultExport {
  const result = ExportSchema.safeParse(parseJson(raw))
  if (!result.success) throw new Error(issueOf(result.error))
  // A contact or card key the forms do not know is kept, never shown.
  return result.data
}
