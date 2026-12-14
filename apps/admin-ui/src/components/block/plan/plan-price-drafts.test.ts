import { describe, expect, test } from 'bun:test'

import type { Models } from '@/lib/api/models'

import {
  buildInitialPriceDrafts,
  formatDiscountInput,
  formatPriceInput,
  inputToMinor,
  minorToInput,
} from './plan-price-drafts'

const baseTime = '2026-12-01T00:00:00Z'

function makePrice(overrides: Partial<Models.PlanPrice>): Models.PlanPrice {
  return {
    id: 'price-1',
    plan_id: 'plan-1',
    code: 'pro-monthly-idr',
    name: 'Pro Monthly',
    description: null,
    billing: 'recurring',
    interval: 'monthly',
    billing_interval: 'month',
    amount: 25000,
    compare_at_amount: null,
    discount_percent: 0,
    currency: 'IDR',
    provider: 'borderpay',
    active: true,
    is_popular: false,
    is_sandbox: false,
    variant_id: null,
    discount_amount: null,
    discount_payments: null,
    discount_ends_at: null,
    created_at: baseTime,
    updated_at: baseTime,
    ...overrides,
  }
}

describe('plan-price-drafts', () => {
  test('formats live price input with thousand separators for IDR and USD', () => {
    expect(formatPriceInput('', 'IDR')).toBe('')
    expect(formatPriceInput('0', 'IDR')).toBe('0')
    expect(formatPriceInput('00', 'IDR')).toBe('0')
    expect(formatPriceInput('025000', 'IDR')).toBe('25.000')
    expect(formatPriceInput('250000', 'IDR')).toBe('250.000')
    expect(formatPriceInput('1250000', 'IDR')).toBe('1.250.000')
    expect(formatPriceInput('Rp 250.000abc', 'IDR')).toBe('250.000')

    expect(formatPriceInput('', 'USD')).toBe('')
    expect(formatPriceInput('3', 'USD')).toBe('3')
    expect(formatPriceInput('3.', 'USD')).toBe('3.')
    expect(formatPriceInput('3.509', 'USD')).toBe('3.50')
    expect(formatPriceInput('.5', 'USD')).toBe('0.5')
    expect(formatPriceInput('1250', 'USD')).toBe('1,250')
    expect(formatPriceInput('1250.5', 'USD')).toBe('1,250.5')
    expect(formatPriceInput('1,250.50', 'USD')).toBe('1,250.50')
  })

  test('clamps discount percent input to whole numbers 0..100', () => {
    expect(formatDiscountInput('')).toBe('')
    expect(formatDiscountInput('0')).toBe('0')
    expect(formatDiscountInput('00')).toBe('0')
    expect(formatDiscountInput('025')).toBe('25')
    expect(formatDiscountInput('100')).toBe('100')
    expect(formatDiscountInput('101')).toBe('100')
    expect(formatDiscountInput('999')).toBe('100')
    expect(formatDiscountInput('50%abc')).toBe('50')
  })

  test('converts major input to minor units and back for IDR and USD', () => {
    expect(inputToMinor('250000', 'IDR')).toBe(250000)
    expect(inputToMinor('250.000', 'IDR')).toBe(250000)
    expect(inputToMinor('250,000', 'IDR')).toBe(250000)
    expect(inputToMinor('1.250.000', 'IDR')).toBe(1250000)
    expect(inputToMinor('0', 'IDR')).toBe(0)
    expect(inputToMinor('', 'IDR')).toBeNull()
    expect(inputToMinor('-100', 'IDR')).toBeNull()
    expect(inputToMinor('abc', 'IDR')).toBeNull()
    expect(minorToInput(250000, 'IDR')).toBe('250.000')
    expect(minorToInput(1250000, 'IDR')).toBe('1.250.000')

    expect(inputToMinor('3', 'USD')).toBe(300)
    expect(inputToMinor('3.50', 'USD')).toBe(350)
    expect(inputToMinor('1,250.50', 'USD')).toBe(125050)
    expect(minorToInput(300, 'USD')).toBe('3')
    expect(minorToInput(350, 'USD')).toBe('3.50')
    expect(minorToInput(125050, 'USD')).toBe('1,250.50')
  })

  test('builds interval drafts separated by sandbox mode', () => {
    const drafts = buildInitialPriceDrafts(
      [
        makePrice({ id: 'live-bp', interval: 'monthly', provider: 'borderpay', amount: 25000 }),
        makePrice({
          id: 'live-ls',
          interval: 'monthly',
          provider: 'lemonsqueezy',
          currency: 'USD',
          amount: 300,
          variant_id: '101',
          is_popular: true,
        }),
        makePrice({
          id: 'test-ls',
          interval: 'monthly',
          provider: 'lemonsqueezy',
          currency: 'USD',
          amount: 500,
          variant_id: '901',
          is_sandbox: true,
        }),
      ],
      false
    )

    const monthly = drafts.find((d) => d.interval === 'monthly')
    expect(monthly?.isPopular).toBe(true)
    expect(monthly?.borderpay.id).toBe('live-bp')
    expect(monthly?.borderpay.enabled).toBe(true)
    expect(monthly?.borderpay.amount).toBe('25.000')
    expect(monthly?.lemonsqueezy.id).toBe('live-ls')
    expect(monthly?.lemonsqueezy.amount).toBe('3')
    expect(monthly?.lemonsqueezy.variantId).toBe('101')
  })
})
