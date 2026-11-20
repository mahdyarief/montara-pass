import { HTTP_METHOD } from '@/types/api'

import type { Models } from '../models'
import type {
  PlanResources,
  PurchaseResources,
  StatsResources,
  SubscriptionResources,
  UserResources,
} from './types/billing'

import { api } from '../client-fetch'
import { clientResource } from '../resource'

export const planServices: PlanResources = {
  // The admin's list is /plans/all, retired plans included; /plans is the public one.
  list: () => api.get('/api/v1/plans/all'),
  // The store sends nothing when its catalog changes, so a super user syncs
  // it by hand; the API also syncs on boot and every 15 minutes.
  sync: () => api.post('/api/v1/plans/sync'),
}

// Read-only lists: GET with offset, limit, search and status.
export const subscriptionServices: SubscriptionResources = {
  list: clientResource<'/api/v1/subscriptions', readonly [HTTP_METHOD.GET], Models.Subscription>(
    '/api/v1/subscriptions',
    [HTTP_METHOD.GET] as const
  ).list,
  // A webhook Lemon Squeezy failed to deliver is made up for by hand.
  sync: () => api.post('/api/v1/subscriptions/sync'),
}

export const purchaseServices: PurchaseResources = clientResource('/api/v1/purchases', [
  HTTP_METHOD.GET,
] as const)

export const statsServices: StatsResources = {
  get: () => api.get('/api/v1/stats'),
}

export const userServices: UserResources = {
  list: (params) => api.get('/api/v1/users', { params }),
}
