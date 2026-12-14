import type { Models } from '@/lib/api/models'

export interface ProviderPriceDraft {
  id?: string
  enabled: boolean
  amount: string
  discountPercent: string
  variantId: string
  active: boolean
}

export interface InlinePlanPriceDraft {
  interval: Models.BillingInterval
  isPopular: boolean
  borderpay: ProviderPriceDraft
  lemonsqueezy: ProviderPriceDraft
}

export const ALL_BILLING_INTERVALS: readonly Models.BillingInterval[] = [
  'monthly',
  'yearly',
  'one_time',
]

export function minorToInput(amount: number, currency: string): string {
  if (currency.toUpperCase() === 'IDR') return String(Math.round(amount))
  const major = amount / 100
  return Number.isInteger(major) ? String(major) : major.toFixed(2)
}

export function inputToMinor(raw: string, currency: string): number | null {
  const cleaned = raw.trim().replaceAll(',', '')
  if (!cleaned) return null
  const num = Number(cleaned)
  if (!Number.isFinite(num) || num < 0) return null
  if (currency.toUpperCase() === 'IDR') return Math.round(num)
  return Math.round(num * 100)
}

function emptyProviderDraft(active = true): ProviderPriceDraft {
  return {
    enabled: false,
    amount: '',
    discountPercent: '',
    variantId: '',
    active,
  }
}

function toProviderDraft(price?: Models.PlanPrice): ProviderPriceDraft {
  if (!price) return emptyProviderDraft()
  return {
    id: price.id,
    enabled: true,
    amount: minorToInput(price.amount, price.currency),
    discountPercent: price.discount_percent > 0 ? String(price.discount_percent) : '',
    variantId: price.variant_id ?? '',
    active: price.active,
  }
}

export function buildInitialPriceDrafts(
  existingPrices: Models.PlanPrice[],
  isSandboxMode: boolean
): InlinePlanPriceDraft[] {
  const modePrices = existingPrices.filter((p) => p.is_sandbox === isSandboxMode)
  return ALL_BILLING_INTERVALS.map((interval) => {
    const bp = modePrices.find((p) => p.interval === interval && p.provider === 'borderpay')
    const ls = modePrices.find((p) => p.interval === interval && p.provider === 'lemonsqueezy')
    return {
      interval,
      isPopular: Boolean(bp?.is_popular || ls?.is_popular),
      borderpay: toProviderDraft(bp),
      lemonsqueezy: toProviderDraft(ls),
    }
  })
}
