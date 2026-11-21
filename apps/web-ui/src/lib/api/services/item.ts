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

import { request } from '../client-fetch'

const path = '/api/v1/items'

/** The CRUD routes, plus the ones that hang off one item. `delete` moves to the trash. */
export const itemServices = {
  list: (params?: ItemListParams) => request<ApiListResponse<Models.Item>>('GET', path, { params }),
  counts: () => request<ApiItemResponse<Models.ItemCounts>>('GET', `${path}/counts`),
  get: (id: string) => request<ApiItemResponse<Models.Item>>('GET', `${path}/${id}`),
  store: (body: ItemCreateRequest) => request<ApiItemResponse<Models.Item>>('POST', path, { body }),
  /** Up to 100 new items at once, from an export (see shared vault-import.ts). */
  import: (items: ItemCreateRequest[], idempotencyKey: string) =>
    request<ApiItemResponse<{ count: number }>>('POST', `${path}/import`, {
      body: { items },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  update: (id: string, body: ItemUpdateRequest) =>
    request<ApiItemResponse<Models.Item>>('PUT', `${path}/${id}`, { body }),
  delete: (id: string) => request<ApiDeleteResponse>('DELETE', `${path}/${id}`),
  restore: (id: string) => request<ApiDeleteResponse>('PUT', `${path}/${id}/restore`),
  forceDelete: (id: string) => request<ApiDeleteResponse>('DELETE', `${path}/${id}/force`),
  setPlacement: (id: string, body: ItemPlacementRequest) =>
    request<ApiItemResponse<Models.Item>>('PUT', `${path}/${id}/placement`, { body }),
  rotateKey: (id: string, body: ItemRotateKeyRequest) =>
    request<ApiItemResponse<Models.Item>>('PUT', `${path}/${id}/key`, { body }),
  /** Every shared item, either way, with its members (Cloud Edition). */
  shared: () => request<ApiListResponse<Models.SharedItem>>('GET', '/api/v1/sharing'),
  members: (id: string) =>
    request<ApiListResponse<Models.ItemMember>>('GET', `${path}/${id}/members`),
  share: (id: string, body: ItemShareRequest) =>
    request<ApiDeleteResponse>('POST', `${path}/${id}/members`, { body }),
  setMemberRole: (id: string, userId: string, role: string) =>
    request<ApiDeleteResponse>('PUT', `${path}/${id}/members/${userId}`, { body: { role } }),
  removeMember: (id: string, userId: string) =>
    request<ApiDeleteResponse>('DELETE', `${path}/${id}/members/${userId}`),
}
