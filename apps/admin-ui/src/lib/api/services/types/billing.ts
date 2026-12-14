import type { AxiosDeleteResponse, AxiosItemResponse, AxiosListResponse } from '@/types/api'

import type { PaginateDto } from '../../dtos/paginate'
import type { Models } from '../../models'

/** Super-user list endpoints take offset, limit, search, status and the store's mode. */
export type BillingListParams = PaginateDto & {
  search?: string
  status?: string
  mode?: Models.StoreMode
}

export type PlanResources = {
  /** Every non-deleted plan with all prices (super user only). */
  list: () => Promise<AxiosItemResponse<Models.Plan[]>>
  create: (input: Models.PlanInput) => Promise<AxiosItemResponse<Models.Plan>>
  update: (id: string, input: Partial<Models.PlanInput>) => Promise<AxiosItemResponse<Models.Plan>>
  remove: (id: string) => Promise<AxiosDeleteResponse>
  /**
   * Read the Lemon Squeezy store's catalog now and answer every plan as it
   * stands after, without touching BorderPay or USDC Solana prices.
   */
  sync: () => Promise<AxiosItemResponse<Models.Plan[]>>
}

export type PlanPriceResources = {
  list: () => Promise<AxiosItemResponse<Models.PlanPrice[]>>
  create: (input: Models.PlanPriceInput) => Promise<AxiosItemResponse<Models.PlanPrice>>
  update: (
    id: string,
    input: Partial<Models.PlanPriceInput>
  ) => Promise<AxiosItemResponse<Models.PlanPrice>>
  remove: (id: string) => Promise<AxiosDeleteResponse>
}

export type SubscriptionResources = {
  list: (params?: BillingListParams) => Promise<AxiosListResponse<Models.Subscription>>
  sync: () => Promise<AxiosItemResponse<{ updated: number }>>
}

export type PurchaseResources = {
  list: (params?: BillingListParams) => Promise<AxiosListResponse<Models.Purchase>>
}

export type StatsResources = {
  get: () => Promise<AxiosItemResponse<Models.Stats>>
}

export type UserResources = {
  list: (params: PaginateDto & { search?: string }) => Promise<AxiosListResponse<Models.Account>>
}
