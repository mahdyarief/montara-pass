import type { Models } from '@montara-pass/shared/api/models'

import { cn } from '@montara-pass/shared/cn'
import { formatDate } from '@montara-pass/shared/date'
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
  PROVIDER_LABEL,
  UNIFIED_BILLING_TERMS,
} from '@montara-pass/shared/plan'
import { IconCheck, IconCreditCard, IconQrcode } from '@tabler/icons-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import { useMemo, useState } from 'react'

import { PAGE_CONTAINER } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toastApiError } from '@/lib/api/api-error'
import { queries } from '@/lib/api/queries'

import { PaymentMethodDialog } from './payment-method-dialog'

const label = 'text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'

function Fact({ name, value, accent }: { name: string; value: string; accent?: boolean }) {
  return (
    <div className="bg-background flex h-[26px] items-center gap-2 rounded-md border px-2.5">
      <dt className={label}>{name}</dt>
      <dd className={cn('m-0 font-mono text-xs font-semibold', accent && 'text-focus')}>{value}</dd>
    </div>
  )
}

function periodNote(subscription: Models.Subscription): string {
  const end = formatDate(subscription.current_period_end)
  const ends = Boolean(subscription.canceled_at) || subscription.plan.provider === 'borderpay'
  return ends ? `, ends ${end}` : `, renews ${end}`
}

export default function BillingBlock() {
  const {
    plan: chosenCode,
    interval: chosenInterval,
    checkout: returned,
  } = useSearch({
    from: '/(app)/billing/',
  })

  const plans = useQuery(queries.billing.plans())
  const overview = useQuery({
    ...queries.billing.overview(),
    refetchInterval: (query) => (paymentPending(query.state.data) ? 5000 : false),
  })
  const subscribe = useMutation({ ...queries.billing.subscribe(), onError: toastApiError })
  const buy = useMutation({ ...queries.billing.buy(), onError: toastApiError })
  const portal = useMutation({ ...queries.billing.portal(), onError: toastApiError })
  const busy = subscribe.isPending || buy.isPending

  const [selectedOffering, setSelectedOffering] = useState<PlanOffering | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dismissedDeepLink, setDismissedDeepLink] = useState(false)

  const subscription = overview.data?.subscription ?? null
  const purchases = useMemo(() => overview.data?.purchases ?? [], [overview.data?.purchases])
  const lifetime = hasPaidPurchase(purchases)

  const offerings = useMemo(() => buildPlanOfferings(plans.data ?? []), [plans.data])

  const deepLinkTarget = useMemo(() => {
    if (!chosenCode || plans.isLoading || overview.isLoading) return null
    const target = offerings.find(
      (o) =>
        (o.plan.code === chosenCode && (!chosenInterval || o.interval === chosenInterval)) ||
        Object.values(o.prices).some((p) => p?.code === chosenCode)
    )
    if (!target) return null
    const blockedRecurring = target.billing === 'recurring' && subscription !== null
    const priceIds = Object.values(target.prices)
      .map((p) => p?.id)
      .filter((id): id is string => Boolean(id))
    const owned = target.billing === 'one_time' && ownedPurchase(purchases, priceIds)
    return !blockedRecurring && !owned ? target : null
  }, [
    chosenCode,
    chosenInterval,
    offerings,
    overview.isLoading,
    plans.isLoading,
    purchases,
    subscription,
  ])

  const featuredOffering = useMemo(() => {
    if (chosenCode) {
      const byPlanOrPrice = offerings.find(
        (o) =>
          (o.plan.code === chosenCode && (!chosenInterval || o.interval === chosenInterval)) ||
          Object.values(o.prices).some((p) => p?.code === chosenCode)
      )
      if (byPlanOrPrice) return byPlanOrPrice
    }
    return offerings.find((o) => o.isPopular) ?? offerings.find((o) => o.interval === 'yearly')
  }, [chosenCode, chosenInterval, offerings])

  const activeOffering = selectedOffering ?? (!dismissedDeepLink ? deepLinkTarget : null)
  const isDialogOpen = dialogOpen || (!dismissedDeepLink && deepLinkTarget !== null)

  const handlePay = (price: Models.PlanPrice) => {
    const mutate = price.billing === 'recurring' ? subscribe.mutate : buy.mutate
    mutate(price.id)
  }

  const SubIcon = subscription?.plan.provider === 'borderpay' ? IconQrcode : IconCreditCard

  const renderPlans = () => {
    if (plans.isLoading) {
      return <Skeleton className="rounded-card h-52 w-full" />
    }
    if (plans.isError) {
      return (
        <div className="rounded-card bg-panel flex flex-wrap items-center justify-between gap-3 border p-4">
          <p className="text-danger text-[13px]">Could not load plans. Try reloading.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void plans.refetch()}>
            Try again
          </Button>
        </div>
      )
    }
    if (!offerings.length) {
      return <p className="text-muted-foreground text-[13px]">No plans are on offer yet.</p>
    }

    return (
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {offerings.map((offering) => {
          const allPlanPrices = offering.plan.prices
          const priceList = Object.values(offering.prices).filter((p): p is Models.PlanPrice =>
            Boolean(p)
          )
          const priceIds = priceList.map((p) => p.id)
          const purchase =
            offering.billing === 'one_time' ? ownedPurchase(purchases, priceIds) : undefined
          const subscribed = offering.billing === 'recurring' && subscription !== null
          const marked = offering.key === featuredOffering?.key

          const primaryPrice =
            offering.prices.borderpay ?? offering.prices.lemonsqueezy ?? priceList[0]
          const secondaryPrice =
            primaryPrice?.provider === 'borderpay'
              ? offering.prices.lemonsqueezy
              : offering.prices.borderpay
          const saving = primaryPrice ? planSaving(primaryPrice, allPlanPrices) : null
          const primaryAmount = primaryPrice ? effectivePriceAmount(primaryPrice) : 0
          const secondaryAmount = secondaryPrice ? effectivePriceAmount(secondaryPrice) : null
          const sandbox = priceList.some((p) => isSandbox(p))
          const features =
            offering.plan.features.length > 0 ? offering.plan.features : [...PLAN_INCLUDES]

          const renderAction = () => {
            if (purchase?.status === 'paid') {
              return (
                <span className="text-muted-foreground mt-auto text-[13px]">You own this.</span>
              )
            }
            if (purchase?.checkout_url) {
              return (
                <Button asChild size="sm" className="mt-auto w-full">
                  <a href={purchase.checkout_url}>Continue payment</a>
                </Button>
              )
            }
            return (
              <Button
                type="button"
                size="sm"
                className={cn('mt-auto w-full', !marked && 'border')}
                variant={marked ? 'primary' : 'secondary'}
                disabled={busy || subscribed || overview.isLoading}
                onClick={() => {
                  setSelectedOffering(offering)
                  setDialogOpen(true)
                }}
              >
                {offering.billing === 'recurring' ? 'Subscribe' : 'Buy once'}
              </Button>
            )
          }

          return (
            <li
              key={offering.key}
              className={cn(
                'rounded-card bg-panel flex flex-col overflow-hidden border',
                marked && 'border-focus'
              )}
            >
              <div className="border-border/60 flex items-center justify-between gap-2 border-b px-4 py-3">
                <span className="text-[13px] font-semibold">
                  {offering.plan.name} {INTERVAL_LABEL[offering.interval]}
                </span>
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  {saving && saving.percent >= 1 && (
                    <span
                      className={cn(
                        'rounded-sm border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums',
                        marked ? 'bg-good/15 text-good border-transparent' : 'text-muted-foreground'
                      )}
                    >
                      <span className="sr-only">Save </span>−{saving.percent}%
                    </span>
                  )}
                  {sandbox && (
                    <span className="text-muted-foreground rounded-sm border px-1.5 py-0.5 font-mono text-[10px]">
                      sandbox
                    </span>
                  )}
                </span>
              </div>

              <div className="flex flex-1 flex-col gap-2.5 p-4">
                {saving && primaryPrice && (
                  <p className={cn(label, 'tabular-nums')}>
                    Was{' '}
                    <s className="decoration-muted-foreground/70 normal-case">
                      {formatPrice(saving.was, primaryPrice.currency, { trimWholeDecimals: true })}
                    </s>
                  </p>
                )}

                {primaryPrice && (
                  <p className="flex flex-wrap items-baseline gap-x-2 font-mono tabular-nums">
                    <span className="text-[26px] leading-none font-semibold tracking-[-0.01em]">
                      {formatPrice(primaryAmount, primaryPrice.currency, {
                        trimWholeDecimals: true,
                      })}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {planPeriod(primaryPrice)}
                    </span>
                  </p>
                )}

                {secondaryPrice && secondaryAmount !== null && (
                  <p className="text-muted-foreground font-mono text-xs tabular-nums">
                    or{' '}
                    {formatPrice(secondaryAmount, secondaryPrice.currency, {
                      trimWholeDecimals: true,
                    })}{' '}
                    via {PROVIDER_LABEL[secondaryPrice.provider]}
                  </p>
                )}

                <p className="text-muted-foreground text-xs">
                  {offering.plan.description ?? 'Choose QRIS or Lemon Squeezy at checkout.'}
                </p>

                <ul className="border-border/60 m-0 mb-3 flex list-none flex-col gap-1.5 border-t pt-3 pl-0">
                  {features.slice(0, 4).map((item) => (
                    <li key={item} className="text-muted-foreground flex items-start gap-2 text-xs">
                      <IconCheck aria-hidden className="text-good mt-0.5 size-3.5 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>

                {renderAction()}
              </div>
            </li>
          )
        })}
      </ul>
    )
  }

  const renderSubscriptionAction = () => {
    if (subscription?.checkout_url) {
      return (
        <Button asChild size="sm">
          <a href={subscription.checkout_url}>Continue payment</a>
        </Button>
      )
    }
    if (subscription) {
      const manageable =
        subscription.status === 'active' && subscription.plan.provider !== 'borderpay'
      if (!manageable) return null
      return (
        <Button
          size="sm"
          variant="outline"
          disabled={portal.isPending}
          onClick={() => portal.mutate()}
        >
          Manage subscription
        </Button>
      )
    }
    if (lifetime) return null
    return (
      <span className="bg-good/15 text-good rounded-sm px-2 py-1 font-mono text-[10px] font-medium tracking-[0.08em] uppercase">
        Free tier
      </span>
    )
  }

  return (
    <div className={cn(PAGE_CONTAINER, 'flex flex-col')}>
      <header className="border-border/60 flex flex-col items-start gap-x-4 gap-y-3 border-b pb-[18px] sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className={label}>Account · Billing</p>
          <h1 className="text-[22px] font-semibold tracking-[-0.01em]">Billing</h1>
          <p className="text-muted-foreground text-[13px]">
            Choose a plan, then pick QRIS or Lemon Squeezy at checkout. USDC on Solana is coming
            soon.
          </p>
        </div>
        <dl className="m-0 flex flex-wrap gap-2">
          <Fact name="Methods" value="QRIS · Lemon Squeezy" accent />
          <Fact name="Solana" value="USDC Soon" />
        </dl>
      </header>

      <div className="flex flex-col gap-6 pt-6">
        {returned && (overview.isLoading || paymentPending(overview.data)) && (
          <p className="rounded-card bg-hover px-4 py-3 text-[13px]">
            Thanks. Your payment is being confirmed; this page updates once it has gone through.
          </p>
        )}

        <section aria-labelledby="current" className="flex flex-col gap-2.5">
          <h2 id="current" className={label}>
            Subscription
          </h2>
          <div className="rounded-card bg-panel flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-3 border px-4 py-3">
            {overview.isLoading ? (
              <Skeleton className="h-4 w-48" />
            ) : (
              <>
                <span className="bg-background inline-flex size-8 shrink-0 items-center justify-center rounded-md border">
                  <SubIcon className="size-4" aria-hidden />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {subscription ? (
                    <>
                      <span className="text-[13px] font-medium">{planName(subscription.plan)}</span>
                      <span className="text-muted-foreground text-xs">
                        {BILLING_STATUS[subscription.status]}
                        {subscription.status === 'active' && periodNote(subscription)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[13px] font-medium">No active subscription</span>
                      <span className="text-muted-foreground text-xs">
                        Pick a plan below to choose QRIS or Lemon Squeezy.
                      </span>
                    </>
                  )}
                </div>
                {renderSubscriptionAction()}
              </>
            )}
          </div>
        </section>

        <section aria-labelledby="plans" className="flex flex-col gap-2.5">
          <h2 id="plans" className={label}>
            Plans
          </h2>
          {renderPlans()}
        </section>

        <div className="grid items-start gap-x-12 gap-y-6 sm:grid-cols-2">
          {[
            { id: 'includes', title: 'Every plan includes', items: PLAN_INCLUDES },
            { id: 'how', title: 'How billing works', items: UNIFIED_BILLING_TERMS },
          ].map(({ id, title, items }) => (
            <section key={id} aria-labelledby={id} className="flex flex-col gap-2.5">
              <h2 id={id} className={label}>
                {title}
              </h2>
              <div className="rounded-card bg-panel overflow-hidden border">
                <ul className="divide-border/60 m-0 list-none divide-y p-0">
                  {items.map((item) => (
                    <li key={item} className="flex items-start gap-3 px-4 py-2.5 text-[13px]">
                      <IconCheck aria-hidden className="text-good mt-0.5 size-4 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ))}
        </div>

        {purchases.length > 0 && (
          <section aria-labelledby="purchases" className="flex flex-col gap-2.5">
            <h2 id="purchases" className={label}>
              Purchases
            </h2>
            <ul className="rounded-card bg-panel divide-border/60 m-0 list-none divide-y overflow-hidden border p-0">
              {purchases.map((purchase) => (
                <li
                  key={purchase.id}
                  className="flex min-h-[48px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
                >
                  <span className="text-[13px] font-medium">{planName(purchase.plan)}</span>
                  <span className="text-muted-foreground font-mono text-xs tabular-nums">
                    {formatPrice(purchase.amount, purchase.currency)} ·{' '}
                    {BILLING_STATUS[purchase.status]}
                    {purchase.paid_at && ` · ${formatDate(purchase.paid_at)}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <PaymentMethodDialog
        offering={activeOffering}
        open={isDialogOpen}
        onOpenChange={(next) => {
          setDialogOpen(next)
          if (!next) {
            setSelectedOffering(null)
            if (deepLinkTarget) setDismissedDeepLink(true)
          }
        }}
        pending={busy}
        onPay={handlePay}
      />
    </div>
  )
}
