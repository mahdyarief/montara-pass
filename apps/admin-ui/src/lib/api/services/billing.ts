import type {
  PlanPriceResources,
  PlanResources,
  PurchaseResources,
  StatsResources,
  SubscriptionResources,
  UserResources,
} from './types/billing'

import { api } from '../client-fetch'

export const planServices: PlanResources = {
  list: () => api.get('/v1/plans/all'),
  create: (input) => api.post('/v1/plans', input),
  update: (id, input) => api.put(`/v1/plans/${id}`, input),
  remove: (id) => api.delete(`/v1/plans/${id}`),
  sync: () => api.post('/v1/plans/sync'),
}

export const planPriceServices: PlanPriceResources = {
  list: () => api.get('/v1/plan-prices'),
  create: (input) => api.post('/v1/plan-prices', input),
  update: (id, input) => api.put(`/v1/plan-prices/${id}`, input),
  remove: (id) => api.delete(`/v1/plan-prices/${id}`),
}

export const subscriptionServices: SubscriptionResources = {
  list: (params) => api.get('/v1/subscriptions', { params }),
  sync: () => api.post('/v1/subscriptions/sync'),
}

export const purchaseServices: PurchaseResources = {
  list: (params) => api.get('/v1/purchases', { params }),
}

export const statsServices: StatsResources = {
  get: () => api.get('/v1/stats'),
}

export const userServices: UserResources = {
  list: (params) => api.get('/v1/users', { params }),
}
