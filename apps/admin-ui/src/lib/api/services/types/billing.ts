import type { AxiosItemResponse, AxiosListResponse } from '@/types/api'

import type { PaginateDto } from '../../dtos/paginate'
import type { Models } from '../../models'

/** Super-user list endpoints take offset, limit, search, status and the store's mode. */
export type BillingListParams = PaginateDto & {
  search?: string
  status?: string
  mode?: Models.StoreMode
}

/**
 * The plans are the Lemon Squeezy store's catalog, so the admin reads and
 * syncs them and never writes one: POST /api/v1/plans and PUT
 * /api/v1/plans/:id are gone (montara-pass v2.0.0).
 */
export type PlanResources = {
  /** Every plan, retired ones included (super user only); not paged. */
  list: () => Promise<AxiosItemResponse<Models.Plan[]>>
  /**
   * Read the store's catalog now and answer every plan as it stands after,
   * for a super user who just changed it there.
   */
  sync: () => Promise<AxiosItemResponse<Models.Plan[]>>
}

export type SubscriptionResources = {
  list: (params?: BillingListParams) => Promise<AxiosListResponse<Models.Subscription>>
  /**
   * Bring every subscription Lemon Squeezy already reported on to what it
   * says now; answers how many changed. One whose first webhook never came
   * cannot be matched and stays pending.
   */
  sync: () => Promise<AxiosItemResponse<{ updated: number }>>
}

export type PurchaseResources = {
  list: (params?: BillingListParams) => Promise<AxiosListResponse<Models.Purchase>>
}

export type StatsResources = {
  /** The counts on the dashboard (super user only). */
  get: () => Promise<AxiosItemResponse<Models.Stats>>
}

export type UserResources = {
  /** The customer accounts, most recently active first (super user only); search matches name or email. */
  list: (params: PaginateDto & { search?: string }) => Promise<AxiosListResponse<Models.Account>>
}
