import type { Models } from './api/models'

import { formatDate } from './date'

export const BILLING_INTERVALS: readonly Models.BillingInterval[] = [
  'monthly',
  'yearly',
  'one_time',
]

export const INTERVAL_LABEL: Record<Models.BillingInterval, string> = {
  monthly: 'Monthly',
  yearly: 'Yearly',
  one_time: 'One-time',
}

export const PROVIDER_LABEL: Record<Models.PlanProvider, string> = {
  borderpay: 'QRIS',
  lemonsqueezy: 'Lemon Squeezy',
  solana_usdc: 'USDC (Solana)',
}

/**
 * A plan price's display name without the product and store environment
 * suffix ("Montara Pass Pro Monthly - Sandbox" reads "Pro Monthly").
 */
export function planName(plan: Pick<Models.PlanPrice, 'name' | 'plan_name'>) {
  return plan.name.replace(/^Montara Pass\s+/i, '').replace(/\s+-\s+sandbox$/i, '')
}

/** A subscription's or a purchase's status, as the billing pages name it. */
export const BILLING_STATUS: Record<
  Models.Subscription['status'] | Models.Purchase['status'],
  string
> = {
  pending: 'Waiting for payment',
  active: 'Active',
  paid: 'Paid',
  canceled: 'Canceled',
  expired: 'Expired',
  failed: 'Payment failed',
  refunded: 'Refunded',
}

/** What comes with every plan, used as fallback when a plan has no custom feature bullets. */
export const PLAN_INCLUDES = [
  'Unlimited devices',
  'Share items with other people, as editor or viewer',
  'Logins, secure notes, cards, contacts and passkeys',
  'Fill and save logins in Chrome and Firefox',
  'Activity log of sign-ins and changes to shared items',
  'Encrypted on your device; the server never reads your vault',
] as const

/** A price sold through BorderPay, which takes the IDR prices in QRIS. */
export const isIDR = (price: Pick<Models.PlanPrice, 'provider'>) => price.provider === 'borderpay'

/** How paying works across all supported payment methods. */
export const UNIFIED_BILLING_TERMS = [
  'QRIS (BorderPay): pay in IDR from any Indonesian bank or e-wallet, one period at a time',
  'Lemon Squeezy: pay in USD by card, PayPal, or Apple Pay; monthly and yearly plans renew until canceled',
  'USDC (Solana): coming soon',
  'One-time plans are paid once and never renew',
] as const

/** How paying works, listed beside what every plan includes, per currency. */
export function billingTerms(currency: string) {
  if (currency === 'IDR') {
    return [
      'Payments are handled by BorderPay, by QRIS',
      'A subscription is paid one period at a time; subscribe again to renew',
      'A one-time plan is paid once and never renews',
    ] as const
  }
  return [
    'Payments are handled by Lemon Squeezy',
    'Monthly and yearly plans renew by themselves',
    'Cancel any time from Manage subscription',
    'A one-time plan is paid once and never renews',
  ] as const
}

/** A one-time plan's purchase that is paid or still being paid, if there is one. */
export function ownedPurchase(purchases: Models.Purchase[], priceIds: string[]) {
  return purchases.find(
    (purchase) =>
      priceIds.includes(purchase.plan_price_id) &&
      (purchase.status === 'paid' || purchase.status === 'pending')
  )
}

/** Whether something was bought outright, which takes the user past the free tier. */
export function hasPaidPurchase(purchases: Models.Purchase[]) {
  return purchases.some((purchase) => purchase.status === 'paid')
}

/** A payment provider has not confirmed yet: the billing pages poll until it has. */
export function paymentPending(overview: Models.BillingOverview | null | undefined) {
  return (
    overview?.subscription?.status === 'pending' ||
    !!overview?.purchases.some((purchase) => purchase.status === 'pending')
  )
}

/** A price synced from Lemon Squeezy's test mode, which takes no real money. */
export const isSandbox = (price: Pick<Models.PlanPrice, 'is_sandbox' | 'name'>) =>
  price.is_sandbox || /\s+-\s+sandbox$/i.test(price.name)

/** The line after the amount: "/ month", "/ year", or "once". */
export function planPeriod(price: Pick<Models.PlanPrice, 'billing_interval' | 'interval'>) {
  if (price.interval === 'monthly') return '/ month'
  if (price.interval === 'yearly') return '/ year'
  if (price.billing_interval) return `/ ${price.billing_interval}`
  return 'once'
}

const TERMS = {
  month: 'renews monthly · cancel any time',
  year: 'renews yearly · cancel any time',
} as const

const TERMS_IDR = 'one period · renew by subscribing again'

/** What paying commits to, in a line. */
export function planTerms(price: Pick<Models.PlanPrice, 'provider' | 'billing_interval'>) {
  if (isIDR(price)) {
    return price.billing_interval ? TERMS_IDR : 'one payment · does not renew'
  }
  return price.billing_interval ? TERMS[price.billing_interval] : 'one payment · does not renew'
}

/** What a plan price's running discount (LS code or admin percent) takes off. */
export function discountOff(price: Models.PlanPrice): number {
  const ended = price.discount_ends_at !== null && Date.parse(price.discount_ends_at) <= Date.now()
  const codeOff = ended ? 0 : (price.discount_amount ?? 0)
  if (codeOff > 0) return Math.min(codeOff, price.amount)
  if (price.discount_percent > 0 && price.discount_percent <= 100) {
    return Math.floor((price.amount * price.discount_percent) / 100)
  }
  return 0
}

/** Effective minor-unit amount after applying any active discount. */
export function effectivePriceAmount(price: Models.PlanPrice): number {
  return Math.max(price.amount - discountOff(price), 0)
}

/**
 * What a price costs now, after its discount, against what it is marked down
 * from (compare_at_amount, 12x monthly sibling of the same provider, or its own
 * amount when discounted), and the share saved. Null when it costs no less.
 */
export function planSaving(price: Models.PlanPrice, siblingPrices: Models.PlanPrice[]) {
  const off = discountOff(price)
  const amount = Math.max(price.amount - off, 0)
  let was = price.compare_at_amount
  if (was === null && price.interval === 'yearly') {
    const match = siblingPrices.find(
      (p) =>
        p.plan_id === price.plan_id &&
        p.interval === 'monthly' &&
        p.provider === price.provider &&
        p.currency === price.currency &&
        isSandbox(p) === isSandbox(price)
    )
    if (match) was = match.amount * 12
  }
  if (off > 0) was = Math.max(was ?? 0, price.amount)
  if (was === null || was <= amount) return null
  const percent = Math.floor(((was - amount) * 100) / was)
  return { amount, was, percent }
}

/** Terms of a price's running discount code, in a line. Null when none. */
export function planOffer(price: Models.PlanPrice, formattedPrice: string) {
  const ended = price.discount_ends_at !== null && Date.parse(price.discount_ends_at) <= Date.now()
  if (ended || !price.discount_amount) return null
  const parts = []
  const n = price.discount_payments
  if (price.billing_interval && n !== null) {
    const unit = n === 1 ? price.billing_interval : `${n} ${price.billing_interval}s`
    parts.push(`first ${unit}, then ${formattedPrice} ${planPeriod(price)}`)
  }
  if (price.discount_ends_at) parts.push(`offer ends ${formatDate(price.discount_ends_at)}`)
  return parts.length ? parts.join(' · ') : null
}

/**
 * A single selectable offering shown to customers: one (plan, interval) pair
 * combining all available payment methods (QRIS BorderPay, Lemon Squeezy,
 * USDC Solana).
 */
export interface PlanOffering {
  key: string
  plan: Models.Plan
  interval: Models.BillingInterval
  billing: 'recurring' | 'one_time'
  isPopular: boolean
  prices: Partial<Record<Models.PlanProvider, Models.PlanPrice>>
}

/**
 * Groups active non-sandbox prices of active plans into customer-facing
 * offerings by (plan, interval).
 */
export function buildPlanOfferings(plans: Models.Plan[]): PlanOffering[] {
  const offerings: PlanOffering[] = []
  for (const plan of plans) {
    if (!plan.is_active) continue
    for (const interval of BILLING_INTERVALS) {
      const matching = plan.prices.filter(
        (p) => p.active && !isSandbox(p) && p.interval === interval
      )
      if (matching.length === 0) continue
      const prices: Partial<Record<Models.PlanProvider, Models.PlanPrice>> = {}
      for (const p of matching) {
        if (!prices[p.provider]) prices[p.provider] = p
      }
      offerings.push({
        key: `${plan.id}:${interval}`,
        plan,
        interval,
        billing: interval === 'one_time' ? 'one_time' : 'recurring',
        isPopular: matching.some((p) => p.is_popular),
        prices,
      })
    }
  }
  return offerings
}

/** Legacy currency constants kept for any consumers referencing them. */
export const CURRENCIES = ['USD', 'IDR'] as const

export const GATEWAY = { USD: 'Lemon Squeezy', IDR: 'BorderPay' } as const

export const BILLING_NOTE = {
  USD: 'VAT and receipts are issued by Lemon Squeezy',
  IDR: 'Paid by QRIS · no card stored',
} as const
