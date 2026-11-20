import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { keepPreviousData, mutationOptions, queryOptions } from '@tanstack/react-query'

import type { PaginateDto } from '../dtos/paginate'
import type { Models } from '../models'

import { services } from '../services'

export const PASSKEY_QUERY_KEY = 'passkeys'
export const SESSION_QUERY_KEY = 'sessions'
export const ACTIVITY_QUERY_KEY = 'activity'
export const IP_BLOCK_QUERY_KEY = 'ip-blocks'

const invalidate = (key: string) => () =>
  void getQueryClient().invalidateQueries({ queryKey: [key] })

export const passkeyQueries = {
  list: () =>
    queryOptions({
      queryKey: [PASSKEY_QUERY_KEY],
      queryFn: async () => (await services.passkeys.list()).data.data,
    }),
  remove: () =>
    mutationOptions({
      mutationFn: async (id: string) => (await services.passkeys.remove(id)).data,
      onSuccess: invalidate(PASSKEY_QUERY_KEY),
    }),
} as const

export const sessionQueries = {
  list: () =>
    queryOptions({
      queryKey: [SESSION_QUERY_KEY],
      queryFn: async () => (await services.sessions.list()).data.data,
    }),
  revoke: () =>
    mutationOptions({
      mutationFn: async (id: string) => (await services.sessions.revoke(id)).data.data,
      onSuccess: invalidate(SESSION_QUERY_KEY),
    }),
  revokeOthers: () =>
    mutationOptions({
      mutationFn: async () => (await services.sessions.revokeOthers()).data.data,
      onSuccess: invalidate(SESSION_QUERY_KEY),
    }),
} as const

export const activityQueries = {
  list: (params: PaginateDto) =>
    queryOptions({
      queryKey: [ACTIVITY_QUERY_KEY, 'list', params],
      queryFn: async () => (await services.activity.list(params)).data,
      placeholderData: keepPreviousData,
    }),
} as const

export const ipBlockQueries = {
  list: (params: PaginateDto & { status?: Models.IPBlock['status'] }) =>
    queryOptions({
      queryKey: [IP_BLOCK_QUERY_KEY, 'list', params],
      queryFn: async () => (await services.ipBlocks.list(params)).data,
      placeholderData: keepPreviousData,
    }),
  create: () =>
    mutationOptions({
      mutationFn: async (body: Parameters<typeof services.ipBlocks.create>[0]) =>
        (await services.ipBlocks.create(body)).data.data,
      onSuccess: invalidate(IP_BLOCK_QUERY_KEY),
    }),
  lift: () =>
    mutationOptions({
      mutationFn: async (id: string) => (await services.ipBlocks.lift(id)).data.data,
      onSuccess: invalidate(IP_BLOCK_QUERY_KEY),
    }),
} as const
