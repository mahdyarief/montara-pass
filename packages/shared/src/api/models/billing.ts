import type { ISO8601DateString } from '../../types/time'

// Billing, Cloud Edition only (apps/api internal/models/billing.go).
// Amounts are in the currency's minor unit; see formatPrice.

/** The provider a price's checkout is opened at (apps/api models/billing.go). */
export type PlanProvider = 'lemonsqueezy' | 'borderpay' | 'solana_usdc'

export type BillingInterval = 'monthly' | 'yearly' | 'one_time'

export interface PlanPrice {
  id: string
  plan_id: string
  plan_name?: string
  code: string
  name: string
  description: string | null
  billing: 'recurring' | 'one_time'
  interval: BillingInterval
  billing_interval: 'month' | 'year' | null
  amount: number
  /** What it is marked down from, above amount; set by hand. */
  compare_at_amount: number | null
  /** Percentage discount (0-100) configured in admin-ui. */
  discount_percent: number
  currency: string
  provider: PlanProvider
  active: boolean
  is_popular: boolean
  is_sandbox: boolean
  /** The Lemon Squeezy variant it is synced from; null for non-LS prices. */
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

export interface Plan {
  id: string
  code: string
  name: string
  description: string | null
  features: string[]
  is_active: boolean
  sort_order: number
  prices: PlanPrice[]
  created_at: ISO8601DateString
  updated_at: ISO8601DateString
}

/**
 * A recurring plan subscription. Lemon Squeezy renews by itself; a BorderPay
 * one is paid one period at a time, and the user subscribes again once it
 * has ended.
 */
export interface Subscription {
  id: string
  plan_price_id: string
  plan_id: string
  status: 'pending' | 'active' | 'canceled' | 'expired'
  current_period_start: ISO8601DateString
  current_period_end: ISO8601DateString
  canceled_at: ISO8601DateString | null
  amount: number
  currency: string
  /** Only while pending: where the payment is finished. */
  checkout_url: string | null
  plan: PlanPrice
  created_at: ISO8601DateString
}

export interface Purchase {
  id: string
  plan_price_id: string
  plan_id: string
  status: 'pending' | 'paid' | 'failed' | 'refunded'
  amount: number
  currency: string
  paid_at: ISO8601DateString | null
  checkout_url: string | null
  plan: PlanPrice
  created_at: ISO8601DateString
}

/** Body of GET /v1/billing/portal: a signed link that expires soon. */
export interface BillingPortal {
  url: string
}

/** Body of GET /v1/billing. */
export interface BillingOverview {
  subscription: Subscription | null
  purchases: Purchase[]
}
