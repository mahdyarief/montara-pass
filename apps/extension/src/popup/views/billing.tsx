import type { Models } from '@montara-pass/shared/api/models'

import { formatPrice } from '@montara-pass/shared/money'
import {
  BILLING_STATUS,
  buildPlanOfferings,
  effectivePriceAmount,
  hasPaidPurchase,
  INTERVAL_LABEL,
  isSandbox,
  ownedPurchase,
  paymentPending,
  PLAN_INCLUDES,
  planName,
  type PlanOffering,
  planPeriod,
  planSaving,
  planTerms,
  PROVIDER_LABEL,
  UNIFIED_BILLING_TERMS,
} from '@montara-pass/shared/plan'
import { errorMessage } from '@montara-pass/shared/string'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  buy,
  getBilling,
  getBillingPortal,
  listPlans,
  SignedOutError,
  subscribe,
} from '../../lib/api'
import { CheckIcon, CloseIcon, CoinIcon, CreditCardIcon, QrIcon } from '../icons'

interface BillingProps {
  onSignedOut: () => void
}

type PaymentChoice = 'borderpay' | 'lemonsqueezy' | 'solana_usdc'

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function open(url: string) {
  window.open(url, '_blank', 'noopener')
}

export default function Billing({ onSignedOut }: BillingProps) {
  const [plans, setPlans] = useState<Models.Plan[]>([])
  const [overview, setOverview] = useState<Models.BillingOverview | null>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [chosenOffering, setChosenOffering] = useState<PlanOffering | null>(null)
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>('borderpay')

  const load = useCallback(async () => {
    try {
      const [onOffer, mine] = await Promise.all([listPlans(), getBilling()])
      setPlans(onOffer)
      setOverview(mine)
      setError('')
    } catch (err) {
      if (err instanceof SignedOutError) onSignedOut()
      else setError(errorMessage(err, 'Billing could not be read'))
    }
  }, [onSignedOut])

  useEffect(() => {
    void load()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  const subscription = overview?.subscription ?? null
  const purchases = overview?.purchases ?? []
  const pending = paymentPending(overview)

  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => void load(), 5000)
    return () => clearInterval(timer)
  }, [pending, load])

  useEffect(() => {
    if (!chosenOffering) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && busy === null) {
        setChosenOffering(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chosenOffering, busy])

  const start = async (key: string, begin: () => Promise<string | null>) => {
    setBusy(key)
    try {
      const url = await begin()
      if (url) open(url)
      setChosenOffering(null)
      await load()
    } catch (err) {
      if (err instanceof SignedOutError) onSignedOut()
      else setError(errorMessage(err, 'That did not work'))
    } finally {
      setBusy(null)
    }
  }

  const offerings = useMemo(() => buildPlanOfferings(plans), [plans])
  const featured = useMemo(
    () => offerings.find((o) => o.isPopular) ?? offerings.find((o) => o.interval === 'yearly'),
    [offerings]
  )
  const lifetime = hasPaidPurchase(purchases)

  const openChooser = (offering: PlanOffering) => {
    const defaultChoice: PaymentChoice = offering.prices.borderpay
      ? 'borderpay'
      : offering.prices.lemonsqueezy?.variant_id
        ? 'lemonsqueezy'
        : 'solana_usdc'
    setPaymentChoice(defaultChoice)
    setChosenOffering(offering)
  }

  const renderSubscriptionAction = () => {
    if (subscription?.checkout_url) {
      return (
        <button className="small" onClick={() => open(subscription.checkout_url!)}>
          Continue payment
        </button>
      )
    }
    if (subscription) {
      return (
        subscription.status === 'active' &&
        subscription.plan.provider !== 'borderpay' && (
          <button
            className="secondary small"
            disabled={busy !== null}
            onClick={() => void start('portal', async () => (await getBillingPortal()).url)}
          >
            Manage subscription
          </button>
        )
      )
    }
    return !lifetime && <span className="billing-pill">Free tier</span>
  }

  const renderPaymentDialog = () => {
    if (!chosenOffering) return null
    const qris = chosenOffering.prices.borderpay
    const ls = chosenOffering.prices.lemonsqueezy
    const lsAvailable = Boolean(ls && ls.variant_id)
    const options: Array<{
      id: PaymentChoice
      label: string
      subtitle: string
      icon: typeof QrIcon
      price?: Models.PlanPrice
      available: boolean
      soon?: boolean
      note: string
    }> = [
      {
        id: 'borderpay',
        label: 'QRIS',
        subtitle: 'BorderPay · Indonesian banks & e-wallets',
        icon: QrIcon,
        price: qris,
        available: Boolean(qris),
        note: qris ? planTerms(qris) : 'Not configured for this plan yet.',
      },
      {
        id: 'lemonsqueezy',
        label: 'Lemon Squeezy',
        subtitle: 'Card, PayPal, or Apple Pay',
        icon: CreditCardIcon,
        price: ls,
        available: lsAvailable,
        note: lsAvailable && ls ? planTerms(ls) : 'Not configured for this plan yet.',
      },
      {
        id: 'solana_usdc',
        label: 'USDC (Solana)',
        subtitle: 'Pay with USDC on the Solana network',
        icon: CoinIcon,
        available: false,
        soon: true,
        note: 'Coming soon',
      },
    ]
    const active = options.find((o) => o.id === paymentChoice && o.available)
    const activePrice = active?.price

    return (
      <div className="pay-dialog-backdrop">
        <button
          type="button"
          className="pay-dialog-scrim"
          aria-label="Close payment method dialog"
          disabled={busy !== null}
          onClick={() => setChosenOffering(null)}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pay-dialog-title"
          className="pay-dialog"
        >
          <div className="pay-dialog-head">
            <div>
              <h2 id="pay-dialog-title">Choose payment method</h2>
              <p className="muted">
                {chosenOffering.plan.name} · {INTERVAL_LABEL[chosenOffering.interval]}
              </p>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close dialog"
              disabled={busy !== null}
              onClick={() => setChosenOffering(null)}
            >
              <CloseIcon />
            </button>
          </div>

          <div role="radiogroup" aria-label="Payment method" className="pay-methods">
            {options.map((opt) => {
              const selected = paymentChoice === opt.id && opt.available
              const effective = opt.price ? effectivePriceAmount(opt.price) : null
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!opt.available || busy !== null}
                  data-selected={selected || undefined}
                  className="pay-method"
                  onClick={() => opt.available && setPaymentChoice(opt.id)}
                >
                  <span className="pay-method-icon">
                    <opt.icon />
                  </span>
                  <span className="pay-method-copy">
                    <span className="pay-method-title">
                      {opt.label}
                      {opt.soon && <span className="plan-chip">Soon</span>}
                    </span>
                    <span className="pay-method-sub">{opt.subtitle}</span>
                    <span className="pay-method-sub">{opt.note}</span>
                  </span>
                  <span className="pay-method-amount">
                    {opt.price && effective !== null
                      ? formatPrice(effective, opt.price.currency, { trimWholeDecimals: true })
                      : opt.soon
                        ? 'USDC'
                        : null}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="pay-dialog-foot">
            <button
              type="button"
              className="secondary"
              disabled={busy !== null}
              onClick={() => setChosenOffering(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!activePrice || busy !== null}
              onClick={() => {
                if (!activePrice) return
                void start(activePrice.id, async () =>
                  activePrice.billing === 'recurring'
                    ? (await subscribe(activePrice.id)).checkout_url
                    : (await buy(activePrice.id)).checkout_url
                )
              }}
            >
              {busy !== null
                ? 'Opening…'
                : active && activePrice
                  ? `Pay ${formatPrice(effectivePriceAmount(activePrice), activePrice.currency, {
                      trimWholeDecimals: true,
                    })} with ${active.label}`
                  : 'Select a payment method'}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const renderBody = () => {
    if (overview === undefined) {
      return !error && <p className="muted">Loading…</p>
    }
    if (overview === null) {
      return <p className="muted">This server takes no payments.</p>
    }
    return (
      <>
        <section className="billing-section" aria-labelledby="billing-subscription">
          <h2 id="billing-subscription" className="eyebrow">
            Subscription
          </h2>
          <div className="field-group billing-row">
            <span className="tile">
              {subscription?.plan.provider === 'borderpay' ? <QrIcon /> : <CreditCardIcon />}
            </span>
            <span className="item-text">
              {subscription ? (
                <>
                  <span className="item-name">{planName(subscription.plan)}</span>
                  <span className="muted">
                    {BILLING_STATUS[subscription.status]}
                    {subscription.status === 'active' &&
                      `, ${subscription.canceled_at || subscription.plan.provider === 'borderpay' ? 'ends' : 'renews'} ${DATE.format(new Date(subscription.current_period_end))}`}
                  </span>
                </>
              ) : (
                <>
                  <span className="item-name">No active subscription</span>
                  <span className="muted">Pick a plan below to choose QRIS or Lemon Squeezy.</span>
                </>
              )}
            </span>
            {renderSubscriptionAction()}
          </div>
        </section>

        <section className="billing-section" aria-labelledby="billing-plans">
          <div className="billing-plans-head">
            <h2 id="billing-plans" className="eyebrow">
              Plans
            </h2>
          </div>
          {offerings.length === 0 ? (
            <p className="muted">No plans are on offer yet.</p>
          ) : (
            <ul className="plan-grid">
              {offerings.map((offering) => {
                const priceList = Object.values(offering.prices).filter(
                  (p): p is Models.PlanPrice => Boolean(p)
                )
                const priceIds = priceList.map((p) => p.id)
                const purchase =
                  offering.billing === 'one_time' ? ownedPurchase(purchases, priceIds) : undefined
                const subscribed = offering.billing === 'recurring' && subscription !== null
                const marked = offering.key === featured?.key
                const primaryPrice =
                  offering.prices.borderpay ?? offering.prices.lemonsqueezy ?? priceList[0]
                const secondaryPrice =
                  primaryPrice?.provider === 'borderpay'
                    ? offering.prices.lemonsqueezy
                    : offering.prices.borderpay
                const saving = primaryPrice ? planSaving(primaryPrice, offering.plan.prices) : null
                const action = offering.billing === 'recurring' ? 'Subscribe' : 'Buy once'

                const renderAction = () => {
                  if (purchase?.status === 'paid') {
                    return <span className="muted plan-action">You own this.</span>
                  }
                  if (purchase?.checkout_url) {
                    return (
                      <button className="plan-action" onClick={() => open(purchase.checkout_url!)}>
                        Continue payment
                      </button>
                    )
                  }
                  return (
                    <button
                      className={marked ? 'plan-action' : 'secondary plan-action'}
                      disabled={busy !== null || subscribed}
                      onClick={() => openChooser(offering)}
                    >
                      {action}
                    </button>
                  )
                }

                return (
                  <li key={offering.key} className="plan-card" data-featured={marked || undefined}>
                    <span className="plan-head">
                      <span className="item-name">
                        {offering.plan.name} {INTERVAL_LABEL[offering.interval]}
                      </span>
                      <span className="plan-chips">
                        {saving && saving.percent >= 1 && (
                          <span className="plan-chip plan-save">
                            <span className="visually-hidden">Save </span>−{saving.percent}%
                          </span>
                        )}
                        {priceList.some((p) => isSandbox(p)) && (
                          <span className="plan-chip">sandbox</span>
                        )}
                      </span>
                    </span>
                    <span className="plan-body">
                      {saving && primaryPrice && (
                        <span className="eyebrow">
                          Was{' '}
                          <s className="plan-was">
                            {formatPrice(saving.was, primaryPrice.currency, {
                              trimWholeDecimals: true,
                            })}
                          </s>
                        </span>
                      )}
                      {primaryPrice && (
                        <span className="plan-price">
                          {formatPrice(effectivePriceAmount(primaryPrice), primaryPrice.currency, {
                            trimWholeDecimals: true,
                          })}{' '}
                          <small>{planPeriod(primaryPrice)}</small>
                        </span>
                      )}
                      {secondaryPrice && (
                        <span className="plan-terms">
                          or{' '}
                          {formatPrice(
                            effectivePriceAmount(secondaryPrice),
                            secondaryPrice.currency,
                            { trimWholeDecimals: true }
                          )}{' '}
                          via {PROVIDER_LABEL[secondaryPrice.provider]}
                        </span>
                      )}
                      {renderAction()}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          <p className="muted billing-hint">
            Choose a plan to pick QRIS (BorderPay) or Lemon Squeezy in a new tab. USDC on Solana is
            coming soon.
          </p>
        </section>

        <div className="billing-facts">
          {[
            {
              id: 'billing-includes',
              title: 'Every plan includes',
              items: PLAN_INCLUDES,
            },
            {
              id: 'billing-how',
              title: 'How billing works',
              items: UNIFIED_BILLING_TERMS,
            },
          ].map(({ id, title, items }) => (
            <section key={id} className="billing-section" aria-labelledby={id}>
              <h2 id={id} className="eyebrow">
                {title}
              </h2>
              <div className="field-group">
                <ul className="billing-checks">
                  {items.map((item) => (
                    <li key={item}>
                      <CheckIcon />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ))}
        </div>

        {purchases.length > 0 && (
          <section className="billing-section" aria-labelledby="billing-purchases">
            <h2 id="billing-purchases" className="eyebrow">
              Purchases
            </h2>
            <ul className="field-group billing-list">
              {purchases.map((purchase) => (
                <li key={purchase.id}>
                  <span className="item-name">{planName(purchase.plan)}</span>
                  <span className="muted mono">
                    {formatPrice(purchase.amount, purchase.currency)} ·{' '}
                    {BILLING_STATUS[purchase.status]}
                    {purchase.paid_at && ` · ${DATE.format(new Date(purchase.paid_at))}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {renderPaymentDialog()}
      </>
    )
  }

  return (
    <div className="stack detail-body tool-body gen-page">
      <header className="tool-page-head">
        <div className="list-title">
          <p className="eyebrow">Account · Billing</p>
          <h1>Billing</h1>
          <p className="muted">
            Your plan, and what you have bought. Pay with QRIS or Lemon Squeezy (USDC Solana soon).
          </p>
        </div>
        <dl className="health-stats">
          <div>
            <dt>Methods</dt>
            <dd className="billing-gateway">QRIS · Lemon Squeezy</dd>
          </div>
          <div>
            <dt>Solana</dt>
            <dd>USDC Soon</dd>
          </div>
        </dl>
      </header>

      <div className="billing-body">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {renderBody()}
      </div>
    </div>
  )
}
