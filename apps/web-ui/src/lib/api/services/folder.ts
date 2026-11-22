import type { FolderRequest } from '@montara-pass/shared/api/dtos/vault/schema'
import type { Models } from '@montara-pass/shared/api/models'
import type {
  ApiDeleteResponse,
  ApiItemResponse,
  ApiListResponse,
} from '@montara-pass/shared/types/api'

import { assertVaultWriteSession } from '../../stores/vault'
import { request } from '../client-fetch'

const path = '/v1/folders'

export const folderServices = {
  list: () => request<ApiListResponse<Models.Folder>>('GET', path),
  store: (body: FolderRequest) => {
    assertVaultWriteSession()
    return request<ApiItemResponse<Models.Folder>>('POST', path, { body })
  },
  update: (id: string, body: FolderRequest) => {
    assertVaultWriteSession()
    return request<ApiItemResponse<Models.Folder>>('PUT', `${path}/${encodeURIComponent(id)}`, {
      body,
    })
  },
  delete: (id: string) => {
    assertVaultWriteSession()
    return request<ApiDeleteResponse>('DELETE', `${path}/${encodeURIComponent(id)}`)
  },
}
