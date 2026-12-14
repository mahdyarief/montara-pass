/**
 * A price from its amount in the currency's minor unit, which the API counts
 * every currency in: cents for USD/USDC, the rupiah itself for IDR.
 */
export function formatPrice(
  amount: number,
  currency: string,
  options?: { trimWholeDecimals?: boolean }
): string {
  const upper = currency.toUpperCase()
  if (upper === 'IDR') {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(amount)
  }
  const value = amount / 100
  const digits = options?.trimWholeDecimals && Number.isInteger(value) ? 0 : 2
  if (upper === 'USDC') {
    const formatted = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: Math.max(digits, 2),
    }).format(value)
    return `${formatted} USDC`
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currencyDisplay: 'narrowSymbol',
    currency: upper,
    minimumFractionDigits: digits,
    maximumFractionDigits: Math.max(digits, 2),
  }).format(value)
}
