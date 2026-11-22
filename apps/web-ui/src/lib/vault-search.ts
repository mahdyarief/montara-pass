import { searchText } from '@/hooks/use-pagination-query'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The list's filters and open item; the search term is kept out of the URL. */
export type VaultSearch = {
  folder?: string
  type?: string
  favorite?: boolean
  item?: string
}

/** Accept only canonical UUID strings for route search params; discard anything else. */
export function searchUuid(value: unknown): string | undefined {
  const text = searchText(value)
  return text && UUID_RE.test(text) ? text : undefined
}

export function validateVaultSearch(search: Record<string, unknown>): VaultSearch {
  return {
    folder: searchUuid(search.folder),
    type: searchText(search.type),
    favorite: search.favorite === true || search.favorite === 'true' ? true : undefined,
    item: searchUuid(search.item),
  }
}
