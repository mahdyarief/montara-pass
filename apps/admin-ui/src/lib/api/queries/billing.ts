import { getQueryClient } from '@montara-pass/shared/react/query-client'
import { keepPreviousData, mutationOptions, queryOptions } from '@tanstack/react-query'

import type { PaginateDto } from '../dtos/paginate'
import type { Models } from '../models'
import type { BillingListParams } from '../services/types/billing'

import { services } from '../services'

export const PLAN_QUERY_KEY = 'plans'
export const PLAN_PRICE_QUERY_KEY = 'plan-prices'
export const SUBSCRIPTION_QUERY_KEY = 'subscriptions'
export const PURCHASE_QUERY_KEY = 'purchases'
export const STATS_QUERY_KEY = 'stats'
export const USER_QUERY_KEY = 'users'

function invalidateCatalog() {
  const qc = getQueryClient()
  void qc.invalidateQueries({ queryKey: [PLAN_QUERY_KEY] })
  void qc.invalidateQueries({ queryKey: [PLAN_PRICE_QUERY_KEY] })
  void qc.invalidateQueries({ queryKey: [STATS_QUERY_KEY] })
}

export const planQueries = {
  list: () =>
    queryOptions({
      queryKey: [PLAN_QUERY_KEY, 'list'],
      queryFn: async () => (await services.plans.list()).data.data,
    }),
  create: () =>
    mutationOptions({
      mutationFn: async (input: Models.PlanInput) => (await services.plans.create(input)).data.data,
      onSuccess: invalidateCatalog,
    }),
  update: () =>
    mutationOptions({
      mutationFn: async ({ id, data }: { id: string; data: Partial<Models.PlanInput> }) =>
        (await services.plans.update(id, data)).data.data,
      onSuccess: invalidateCatalog,
    }),
  remove: () =>
    mutationOptions({
      mutationFn: async (id: string) => {
        await services.plans.remove(id)
      },
      onSuccess: invalidateCatalog,
    }),
  sync: () =>
    mutationOptions({
      mutationFn: async () => (await services.plans.sync()).data.data,
      onSuccess: (plans) => {
        getQueryClient().setQueryData([PLAN_QUERY_KEY, 'list'], plans)
        void getQueryClient().invalidateQueries({ queryKey: [PLAN_PRICE_QUERY_KEY] })
        void getQueryClient().invalidateQueries({ queryKey: [STATS_QUERY_KEY] })
      },
    }),
} as const

export const planPriceQueries = {
  list: () =>
    queryOptions({
      queryKey: [PLAN_PRICE_QUERY_KEY, 'list'],
      queryFn: async () => (await services.planPrices.list()).data.data,
    }),
  create: () =>
    mutationOptions({
      mutationFn: async (input: Models.PlanPriceInput) =>
        (await services.planPrices.create(input)).data.data,
      onSuccess: invalidateCatalog,
    }),
  update: () =>
    mutationOptions({
      mutationFn: async ({ id, data }: { id: string; data: Partial<Models.PlanPriceInput> }) =>
        (await services.planPrices.update(id, data)).data.data,
      onSuccess: invalidateCatalog,
    }),
  remove: () =>
    mutationOptions({
      mutationFn: async (id: string) => {
        await services.planPrices.remove(id)
      },
      onSuccess: invalidateCatalog,
    }),
} as const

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
