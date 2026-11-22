import type { FolderRequest } from '@montara-pass/shared/api/dtos/vault/schema'

import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { mutationOptions } from '@tanstack/react-query'

import { FOLDER_QUERY_KEY, ITEM_QUERY_KEY } from '../query-keys'
import { services } from '../services'

export { FOLDER_QUERY_KEY }

const create = () => {
  const qc = getQueryClient()

  return mutationOptions({
    mutationFn: async (reqBody: FolderRequest) => {
      return services.folders.store(reqBody)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [FOLDER_QUERY_KEY] })
    },
  })
}

const update = (id: string) => {
  const qc = getQueryClient()

  return mutationOptions({
    mutationFn: async (reqBody: FolderRequest) => {
      return services.folders.update(id, reqBody)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [FOLDER_QUERY_KEY] })
    },
  })
}

const del = () => {
  const qc = getQueryClient()

  return mutationOptions({
    mutationFn: async (id: string) => {
      return services.folders.delete(id)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [FOLDER_QUERY_KEY] })
      // Deleting a folder unfiles the items that were in it.
      qc.invalidateQueries({ queryKey: [ITEM_QUERY_KEY] })
    },
  })
}

export const folderQueries = { create, update, delete: del } as const
