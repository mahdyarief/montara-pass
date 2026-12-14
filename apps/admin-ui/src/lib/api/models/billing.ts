import type {
  BillingInterval as SharedBillingInterval,
  Plan as SharedPlan,
  PlanPrice as SharedPlanPrice,
  PlanProvider as SharedPlanProvider,
  Purchase as SharedPurchase,
  Subscription as SharedSubscription,
} from '@montara-pass/shared/api/models/billing'
import type { ISO8601DateString } from '@montara-pass/shared/types/time'

export type Plan = SharedPlan
export type PlanPrice = SharedPlanPrice
export type PlanProvider = SharedPlanProvider
export type BillingInterval = SharedBillingInterval

export interface PlanInput {
  code?: string
  name: string
  description?: string | null
  features?: string[]
  is_active: boolean
  sort_order?: number
}

export interface PlanPriceInput {
  plan_id: string
  code?: string
  name?: string
  description?: string | null
  interval: BillingInterval
  provider: PlanProvider
  amount: number
  compare_at_amount?: number | null
  discount_percent?: number
  currency: string
  variant_id?: string | null
  active?: boolean
  is_popular?: boolean
  is_sandbox?: boolean
}

/** The payment store's modes: live takes real money, test does not. */
export const STORE_MODES = ['live', 'test'] as const
export type StoreMode = (typeof STORE_MODES)[number]

/** Who a subscription or purchase belongs to; only the super user's lists carry it. */
export interface Customer {
  name: string
  email: string
}

export const SUBSCRIPTION_STATUSES = ['pending', 'active', 'canceled', 'expired'] as const
export const PURCHASE_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const

/** A recurring plan's subscription, with the customer who holds it. */
export interface Subscription extends SharedSubscription {
  user_id: string
  user: Customer
}

export interface Purchase extends SharedPurchase {
  user_id: string
  user: Customer
}

/**
 * Body of GET /v1/stats: customer accounts (super users left out), the
 * ones made in the last 30 days, the customers in a paid subscription
 * period, and the plans.
 */
export interface Stats {
  users: number
  new_users_30d: number
  subscribed_users: number
  plans: number
  plans_on_offer: number
  /** One row per currency a subscription was paid in, largest first. */
  subscription_revenue: Revenue[]
}

/**
 * What subscriptions paid in one currency, in its minor unit: in all, and in
 * the last 30 days by payment date. A refunded period is left out.
 */
export interface Revenue {
  currency: string
  total: number
  last_30d: number
}

/** A customer account on the super user's list (GET /v1/users), super users left out. */
export interface Account {
  id: string
  name: string
  email: string
  /**
   * The paid plan held: a subscription in a paid period before a paid
   * one-time purchase, the latest first; null for a free account.
   */
  plan: {
    name: string
    billing: 'recurring' | 'one_time'
    interval: BillingInterval
    billing_interval: 'month' | 'year' | null
  } | null
  /** active once the email is verified. */
  status: 'active' | 'unverified'
  created_at: ISO8601DateString
  /** The last session renewal or sign-in on record; null when it never signed in. */
  last_active_at: ISO8601DateString | null
}
