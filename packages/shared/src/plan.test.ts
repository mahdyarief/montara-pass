import { describe, expect, test } from 'bun:test'

import type { Models } from './api/models'

import { formatPrice } from './money'
import { buildPlanOfferings, effectivePriceAmount, planSaving } from './plan'

const baseTime = '2026-12-01T00:00:00Z'

function makePrice(overrides: Partial<Models.PlanPrice>): Models.PlanPrice {
  return {
    id: 'price-1',
    plan_id: 'plan-pro',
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

describe('formatPrice', () => {
  test('formats IDR, USD, and USDC', () => {
    expect(formatPrice(25000, 'IDR')).toContain('25.000')
    expect(formatPrice(300, 'USD')).toBe('$3.00')
    expect(formatPrice(300, 'USD', { trimWholeDecimals: true })).toBe('$3')
    expect(formatPrice(2500, 'USDC', { trimWholeDecimals: true })).toBe('25 USDC')
  })
})

describe('plan helpers', () => {
  test('computes discount_percent and yearly savings against monthly sibling', () => {
    const monthly = makePrice({ id: 'm', interval: 'monthly', amount: 25000 })
    const yearly = makePrice({
      id: 'y',
      interval: 'yearly',
      billing_interval: 'year',
      amount: 250000,
      discount_percent: 10,
      is_popular: true,
    })

    expect(effectivePriceAmount(yearly)).toBe(225000)
    const saving = planSaving(yearly, [monthly, yearly])
    expect(saving).not.toBeNull()
    expect(saving?.amount).toBe(225000)
    expect(saving?.was).toBe(300000)
    expect(saving?.percent).toBe(25)
  })

  test('groups active non-sandbox prices into unified offerings by interval', () => {
    const plan: Models.Plan = {
      id: 'plan-pro',
      code: 'pro',
      name: 'Pro',
      description: 'Pro tier',
      features: ['Unlimited devices'],
      is_active: true,
      sort_order: 0,
      created_at: baseTime,
      updated_at: baseTime,
      prices: [
        makePrice({ id: 'idr-m', interval: 'monthly', provider: 'borderpay', currency: 'IDR' }),
        makePrice({
          id: 'usd-m',
          interval: 'monthly',
          provider: 'lemonsqueezy',
          currency: 'USD',
          amount: 300,
          variant_id: '101',
        }),
        makePrice({
          id: 'usd-m-sandbox',
          interval: 'monthly',
          provider: 'lemonsqueezy',
          currency: 'USD',
          amount: 300,
          is_sandbox: true,
          variant_id: '901',
        }),
        makePrice({
          id: 'idr-y',
          interval: 'yearly',
          billing_interval: 'year',
          provider: 'borderpay',
          currency: 'IDR',
          amount: 250000,
          is_popular: true,
        }),
      ],
    }

    const offerings = buildPlanOfferings([plan])
    expect(offerings).toHaveLength(2)
    expect(offerings[0].interval).toBe('monthly')
    expect(offerings[0].prices.borderpay?.id).toBe('idr-m')
    expect(offerings[0].prices.lemonsqueezy?.id).toBe('usd-m')
    expect(offerings[1].interval).toBe('yearly')
    expect(offerings[1].isPopular).toBe(true)
  })
})
