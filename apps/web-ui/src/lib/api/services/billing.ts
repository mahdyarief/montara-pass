import type { Models } from '@montara-pass/shared/api/models'
import type { ApiItemResponse, ApiListResponse } from '@montara-pass/shared/types/api'

import { request } from '../client-fetch'

export const billingServices = {
  /** Active plans with nested purchasable prices; public. */
  plans: () => request<ApiListResponse<Models.Plan>>('GET', '/v1/plans'),
  overview: () => request<ApiItemResponse<Models.BillingOverview>>('GET', '/v1/billing'),
  /** Starts checkout for a specific PlanPrice and returns checkout_url. */
  subscribe: (planPriceId: string) =>
    request<ApiItemResponse<Models.Subscription>>('POST', '/v1/billing/subscriptions', {
      body: { plan_price_id: planPriceId },
    }),
  buy: (planPriceId: string) =>
    request<ApiItemResponse<Models.Purchase>>('POST', '/v1/billing/purchases', {
      body: { plan_price_id: planPriceId },
    }),
  /** The customer portal, where a subscription is cancelled or its card changed. */
  portal: () => request<ApiItemResponse<Models.BillingPortal>>('GET', '/v1/billing/portal'),
}
