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

function addThousandSeparators(digits: string, separator: '.' | ','): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator)
}

export function formatPriceInput(raw: string, currency: string): string {
  if (currency.toUpperCase() === 'IDR') {
    const digits = raw.replace(/\D/g, '')
    if (!digits) return ''
    const normalized = digits.replace(/^0+(?=\d)/, '')
    return addThousandSeparators(normalized, '.')
  }

  const cleaned = raw.replace(/[^\d.]/g, '')
  if (!cleaned) return ''
  const dotIndex = cleaned.indexOf('.')
  const hasDot = dotIndex !== -1
  const intRaw = hasDot ? cleaned.slice(0, dotIndex) : cleaned
  const fracRaw = hasDot
    ? cleaned
        .slice(dotIndex + 1)
        .replace(/\./g, '')
        .slice(0, 2)
    : ''
  const intNormalized = intRaw === '' && hasDot ? '0' : intRaw.replace(/^0+(?=\d)/, '')
  const intPart = addThousandSeparators(intNormalized, ',')
  return hasDot ? `${intPart}.${fracRaw}` : intPart
}

export function formatDiscountInput(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  const normalized = digits.replace(/^0+(?=\d)/, '')
  const num = Number(normalized)
  if (num > 100) return '100'
  return normalized
}

export function parseDiscountPercent(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return 0
  if (!/^\d+$/.test(trimmed)) return null
  const n = Number(trimmed)
  if (n < 0 || n > 100) return null
  return n
}

export function minorToInput(amount: number, currency: string): string {
  if (currency.toUpperCase() === 'IDR') {
    return formatPriceInput(String(Math.round(amount)), 'IDR')
  }
  const major = amount / 100
  const raw = Number.isInteger(major) ? String(major) : major.toFixed(2)
  return formatPriceInput(raw, currency)
}

export function inputToMinor(raw: string, currency: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (currency.toUpperCase() === 'IDR') {
    const cleaned = trimmed.replace(/[.,\s]/g, '')
    if (!/^\d+$/.test(cleaned)) return null
    const num = Number(cleaned)
    if (!Number.isFinite(num) || num < 0) return null
    return Math.round(num)
  }
  const cleaned = trimmed.replaceAll(',', '')
  if (!cleaned) return null
  const num = Number(cleaned)
  if (!Number.isFinite(num) || num < 0) return null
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

export type PriceFieldErrors = Partial<
  Record<`${Models.BillingInterval}.${'borderpay' | 'lemonsqueezy'}`, string>
>

export function validatePriceDrafts(drafts: InlinePlanPriceDraft[]): PriceFieldErrors {
  const nextErrors: PriceFieldErrors = {}
  for (const draft of drafts) {
    for (const provider of ['borderpay', 'lemonsqueezy'] as const) {
      const slot = draft[provider]
      if (!slot.enabled) continue
      const currency = provider === 'borderpay' ? 'IDR' : 'USD'
      if (inputToMinor(slot.amount, currency) === null) {
        nextErrors[`${draft.interval}.${provider}`] = 'Enter a valid non-negative price.'
        continue
      }
      if (parseDiscountPercent(slot.discountPercent) === null) {
        nextErrors[`${draft.interval}.${provider}`] = 'Discount must be a whole number 0 to 100.'
        continue
      }
      if (
        provider === 'lemonsqueezy' &&
        slot.variantId.trim() &&
        !/^[0-9]{1,20}$/.test(slot.variantId.trim())
      ) {
        nextErrors[`${draft.interval}.${provider}`] = 'Variant ID must contain digits only.'
      }
    }
  }
  return nextErrors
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
