import type { ItemCreateRequest } from './api/dtos/vault/schema'
import type { VaultExport } from './vault-export'

import { encryptFolderName, encryptNewItem, type VaultKeys } from './crypto/vault'
import { errorMessage } from './string'

/** What the API takes in one import request (internal/dtos/vault.go maxImportItems). */
const BATCH_ITEMS = 100
/** Kept well under the API's 4 MB body limit: one note alone can take 64 KB. */
const BATCH_BYTES = 2 * 1024 * 1024
/** The API's caps on one item, in decoded bytes (internal/dtos/vault.go). */
const MAX_ITEM_DATA = 65536
const MAX_WRAPPED_KEY = 1024
/** Tries of one request refused for the rate limit (120 a minute) or lost on the way. */
const TRIES = 5

/** The calls an import makes, given by the web app and the extension from their own API clients. */
export interface ImportApi {
  /** The user's folders as they are now, names decrypted. */
  listFolders: () => Promise<readonly { id: string; name: string }[]>
  createFolder: (encryptedName: string) => Promise<{ id: string }>
  /**
   * One batch. `idempotencyKey` is the same on every try of a batch, so a
   * try that did land and lost its answer is not imported twice.
   */
  importItems: (items: ItemCreateRequest[], idempotencyKey: string) => Promise<unknown>
}

/** Bytes a base64 string decodes to. */
const decodedLength = (b64: string) =>
  Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0)

/**
 * A request sent again while it can still go through: refused for the rate
 * limit, which runs nothing, or lost on the network. Anything else is thrown.
 */
async function retrying<T>(send: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send()
    } catch (error) {
      const status = (error as { status?: unknown }).status
      const limited = status === 429
      if (attempt >= TRIES || !(limited || status === undefined)) throw error
      await new Promise((resolve) => setTimeout(resolve, limited ? 15_000 : 2_000 * attempt))
    }
  }
}

/**
 * Put an export file's items in the vault, each encrypted here under a new
 * item key, the user its owner. A folder is matched by name and made when
 * the vault has none of that name. Every item is encrypted and checked
 * against the API's limits before anything is sent. Answers how many items
 * were imported; when a batch fails the error says how many had landed.
 */
export async function importVault(
  keys: VaultKeys,
  file: VaultExport,
  api: ImportApi
): Promise<number> {
  const encrypted = await Promise.all(
    file.items.map(async (item) => ({
      item,
      sealed: await encryptNewItem(keys, item.secret, item.type),
    }))
  )
  for (const { item, sealed } of encrypted) {
    if (
      decodedLength(sealed.encrypted_data) > MAX_ITEM_DATA ||
      decodedLength(sealed.encrypted_item_key) > MAX_WRAPPED_KEY
    ) {
      throw new Error(`"${item.secret.name}" is too large to store. Nothing was imported.`)
    }
  }

  const folderIds = new Map<string, string>()
  for (const folder of await api.listFolders()) {
    if (!folderIds.has(folder.name)) folderIds.set(folder.name, folder.id)
  }
  const wanted = new Set([...file.folders, ...file.items.flatMap((i) => i.folder ?? [])])
  for (const name of wanted) {
    if (folderIds.has(name)) continue
    const encryptedName = await encryptFolderName(keys, name)
    const { id } = await retrying(() => api.createFolder(encryptedName))
    folderIds.set(name, id)
  }

  const requests: ItemCreateRequest[] = encrypted.map(({ item, sealed }) => ({
    type: item.type,
    folder_id: (item.folder && folderIds.get(item.folder)) || null,
    favorite: item.favorite,
    ...sealed,
  }))

  let done = 0
  let batch: ItemCreateRequest[] = []
  let bytes = 0
  const send = async () => {
    const items = batch
    const key = crypto.randomUUID()
    try {
      await retrying(() => api.importItems(items, key))
    } catch (error) {
      // No item landed yet, though the folders may have: the caller shows
      // the API's own error.
      if (!done) throw error
      const message = errorMessage(error, 'the import failed')
      throw new Error(`Imported ${done} of ${requests.length} items, then: ${message}`)
    }
    done += items.length
    batch = []
    bytes = 0
  }
  for (const request of requests) {
    const size = request.encrypted_data.length + request.encrypted_item_key.length
    if (batch.length && (batch.length === BATCH_ITEMS || bytes + size > BATCH_BYTES)) await send()
    batch.push(request)
    bytes += size
  }
  if (batch.length) await send()
  return done
}
