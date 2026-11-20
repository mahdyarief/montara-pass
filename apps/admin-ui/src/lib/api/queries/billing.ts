import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { keepPreviousData, mutationOptions, queryOptions } from '@tanstack/react-query'

import type { PaginateDto } from '../dtos/paginate'
import type { BillingListParams } from '../services/types/billing'

import { services } from '../services'

export const PLAN_QUERY_KEY = 'plans'
export const SUBSCRIPTION_QUERY_KEY = 'subscriptions'
export const PURCHASE_QUERY_KEY = 'purchases'
export const STATS_QUERY_KEY = 'stats'
export const USER_QUERY_KEY = 'users'

const planList = () =>
  queryOptions({
    queryKey: [PLAN_QUERY_KEY, 'list'],
    queryFn: async () => (await services.plans.list()).data.data,
  })

/**
 * Reads the Lemon Squeezy catalog now. The answer is every plan as it stands
 * after the sync, so it is put in the cache rather than fetched again.
 */
const planSync = () =>
  mutationOptions({
    mutationFn: async () => (await services.plans.sync()).data.data,
    onSuccess: (plans) => {
      getQueryClient().setQueryData([PLAN_QUERY_KEY, 'list'], plans)
      // A sync moves what is on offer, and the dashboard counts that.
      void getQueryClient().invalidateQueries({ queryKey: [STATS_QUERY_KEY] })
    },
  })

export const planQueries = { list: planList, sync: planSync } as const

// A page of a super-user list; the page before stays on screen while the next arrives.

export const subscriptionQueries = {
  list: (params: BillingListParams) =>
    queryOptions({
      queryKey: [SUBSCRIPTION_QUERY_KEY, 'list', params],
      queryFn: async () => (await services.subscriptions.list(params)).data,
      placeholderData: keepPreviousData,
    }),
  sync: () =>
    mutationOptions({
      mutationFn: async () => (await services.subscriptions.sync()).data.data,
      onSuccess: () => {
        // Every page may have moved, and the dashboard counts subscribers.
        void getQueryClient().invalidateQueries({ queryKey: [SUBSCRIPTION_QUERY_KEY] })
        void getQueryClient().invalidateQueries({ queryKey: [STATS_QUERY_KEY] })
      },
    }),
} as const

export const purchaseQueries = {
  list: (params: BillingListParams) =>
    queryOptions({
      queryKey: [PURCHASE_QUERY_KEY, 'list', params],
      queryFn: async () => (await services.purchases.list(params)).data,
      placeholderData: keepPreviousData,
    }),
} as const

export const statsQueries = {
  overview: () =>
    queryOptions({
      queryKey: [STATS_QUERY_KEY],
      queryFn: async () => (await services.stats.get()).data.data,
    }),
} as const

export const userQueries = {
  list: (params: PaginateDto & { search?: string }) =>
    queryOptions({
      queryKey: [USER_QUERY_KEY, 'list', params],
      queryFn: async () => (await services.users.list(params)).data,
      placeholderData: keepPreviousData,
    }),
} as const
