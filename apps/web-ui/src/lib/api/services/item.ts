import type {
  ItemCreateRequest,
  ItemListParams,
  ItemPlacementRequest,
  ItemRotateKeyRequest,
  ItemShareRequest,
  ItemUpdateRequest,
} from '@montara-pass/shared/api/dtos/vault/schema'
import type { Models } from '@montara-pass/shared/api/models'
import type {
  ApiDeleteResponse,
  ApiItemResponse,
  ApiListResponse,
} from '@montara-pass/shared/types/api'

import { assertVaultWriteSession } from '../../stores/vault'
import { request } from '../client-fetch'

const path = '/v1/items'

/** The CRUD routes, plus the ones that hang off one item. `delete` moves to the trash. */
export const itemServices = {
  list: (params?: ItemListParams) => request<ApiListResponse<Models.Item>>('GET', path, { params }),
  counts: () => request<ApiItemResponse<Models.ItemCounts>>('GET', `${path}/counts`),
  get: (id: string) =>
    request<ApiItemResponse<Models.Item>>('GET', `${path}/${encodeURIComponent(id)}`),
  store: (body: ItemCreateRequest) => {
    assertVaultWriteSession()
    return request<ApiItemResponse<Models.Item>>('POST', path, { body })
  },
  /** Up to 100 new items at once, from an export (see shared vault-import.ts). */
  import: (items: ItemCreateRequest[], idempotencyKey: string) => {
    assertVaultWriteSession()
    return request<ApiItemResponse<{ count: number }>>('POST', `${path}/import`, {
      body: { items },
      headers: { 'Idempotency-Key': idempotencyKey },
    })
  },
  update: (id: string, body: ItemUpdateRequest) => {
    assertVaultWriteSession()
    return request<ApiItemResponse<Models.Item>>('PUT', `${path}/${encodeURIComponent(id)}`, {
      body,
    })
  },
  delete: (id: string) => {
    assertVaultWriteSession()
    return request<ApiDeleteResponse>('DELETE', `${path}/${encodeURIComponent(id)}`)
  },
  restore: (id: string) => {
    assertVaultWriteSession()
    return request<ApiDeleteResponse>('PUT', `${path}/${encodeURIComponent(id)}/restore`)
  },
  forceDelete: (id: string) => {
    assertVaultWriteSession()
    return request<ApiDeleteResponse>('DELETE', `${path}/${encodeURIComponent(id)}/force`)
  },
  setPlacement: (id: string, body: ItemPlacementRequest) => {
    assertVaultWriteSession()
    return request<ApiItemResponse<Models.Item>>(
      'PUT',
      `${path}/${encodeURIComponent(id)}/placement`,
      { body }
    )
  },
  rotateKey: (id: string, body: ItemRotateKeyRequest) => {
    assertVaultWriteSession()
    return request<ApiItemResponse<Models.Item>>('PUT', `${path}/${encodeURIComponent(id)}/key`, {
      body,
    })
  },
  /** Every shared item, either way, with its members (Cloud Edition). */
  shared: () => request<ApiListResponse<Models.SharedItem>>('GET', '/v1/sharing'),
  members: (id: string) =>
    request<ApiListResponse<Models.ItemMember>>('GET', `${path}/${encodeURIComponent(id)}/members`),
  share: (id: string, body: ItemShareRequest) => {
    assertVaultWriteSession()
    return request<ApiDeleteResponse>('POST', `${path}/${encodeURIComponent(id)}/members`, { body })
  },
  setMemberRole: (id: string, userId: string, role: string) => {
    assertVaultWriteSession()
    return request<ApiDeleteResponse>(
      'PUT',
      `${path}/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
      { body: { role } }
    )
  },
  removeMember: (id: string, userId: string) => {
    assertVaultWriteSession()
    return request<ApiDeleteResponse>(
      'DELETE',
      `${path}/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`
    )
  },
}
