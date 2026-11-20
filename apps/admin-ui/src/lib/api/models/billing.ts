import type { ISO8601DateString } from '@/types/time'

// Billing, Enterprise Edition only (montara-pass apps/server internal/models/billing.go).
// Amounts are in the currency's minor unit; see formatPrice.

export interface Plan {
  id: string
  code: string
  name: string
  description: string | null
  billing: 'recurring' | 'one_time'
  billing_interval: 'month' | 'year' | null
  amount: number
  /** What it is marked down from, above amount; set by hand, as Lemon Squeezy has no such price. */
  compare_at_amount: number | null
  currency: string
  active: boolean
  /** The Lemon Squeezy variant it is synced from; null for a plan from before the sync. */
  variant_id: string | null
  /**
   * A public Lemon Squeezy discount code, filled in at its checkout: the
   * amount it takes off, how many payments it takes it off (null: all of
   * them), and when it ends (null: never). Null when there is none.
   */
  discount_amount: number | null
  discount_payments: number | null
  discount_ends_at: ISO8601DateString | null
  created_at: ISO8601DateString
  updated_at: ISO8601DateString
}

/** The Lemon Squeezy store's modes: live takes real money, test does not. */
export const STORE_MODES = ['live', 'test'] as const
export type StoreMode = (typeof STORE_MODES)[number]

/**
 * A plan synced from the store's test mode, whose names end in " - Sandbox"
 * (montara-pass packages/shared isSandbox; the API's mode filter reads them alike).
 */
export const isSandbox = (plan: Plan) => /\s+-\s+sandbox$/i.test(plan.name)

/** Who a subscription or purchase belongs to; only the super user's lists carry it. */
export interface Customer {
  name: string
  email: string
}

export const SUBSCRIPTION_STATUSES = ['pending', 'active', 'canceled', 'expired'] as const
export const PURCHASE_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const

/** A recurring plan's subscription, renewed by Lemon Squeezy until it is cancelled. */
export interface Subscription {
  id: string
  user_id: string
  plan_id: string
  status: (typeof SUBSCRIPTION_STATUSES)[number]
  current_period_start: ISO8601DateString
  current_period_end: ISO8601DateString
  canceled_at: ISO8601DateString | null
  amount: number
  currency: string
  checkout_url: string | null
  plan: Plan
  user: Customer
  created_at: ISO8601DateString
}

export interface Purchase {
  id: string
  user_id: string
  plan_id: string
  status: (typeof PURCHASE_STATUSES)[number]
  amount: number
  currency: string
  paid_at: ISO8601DateString | null
  checkout_url: string | null
  plan: Plan
  user: Customer
  created_at: ISO8601DateString
}

/**
 * Body of GET /api/v1/stats: customer accounts (super users left out), the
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

/** A customer account on the super user's list (GET /api/v1/users), super users left out. */
export interface Account {
  id: string
  name: string
  email: string
  /**
   * The paid plan held: a subscription in a paid period before a paid
   * one-time purchase, the latest first; null for a free account.
   */
  plan: Pick<Plan, 'name' | 'billing' | 'billing_interval'> | null
  /** active once the email is verified. */
  status: 'active' | 'unverified'
  created_at: ISO8601DateString
  /** The last session renewal or sign-in on record; null when it never signed in. */
  last_active_at: ISO8601DateString | null
}
