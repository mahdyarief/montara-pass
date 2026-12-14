import type { Models } from '@montara-pass/shared/api/models'

import { cn } from '@montara-pass/shared/cn'
import { formatPrice } from '@montara-pass/shared/money'
import {
  effectivePriceAmount,
  INTERVAL_LABEL,
  type PlanOffering,
  planOffer,
  planSaving,
  planTerms,
} from '@montara-pass/shared/plan'
import { IconCheck, IconCreditCard, IconCurrencySolana, IconQrcode } from '@tabler/icons-react'
import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export type PaymentChoice = 'borderpay' | 'lemonsqueezy' | 'solana_usdc'

interface PaymentMethodDialogProps {
  offering: PlanOffering | null
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  onPay: (price: Models.PlanPrice) => void
}

interface MethodOption {
  id: PaymentChoice
  label: string
  subtitle: string
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  price?: Models.PlanPrice
  available: boolean
  soon?: boolean
  unavailableNote: string
}

export function PaymentMethodDialog({
  offering,
  open,
  onOpenChange,
  pending,
  onPay,
}: PaymentMethodDialogProps) {
  const options = useMemo<MethodOption[]>(() => {
    if (!offering) return []
    const qris = offering.prices.borderpay
    const ls = offering.prices.lemonsqueezy
    return [
      {
        id: 'borderpay',
        label: 'QRIS',
        subtitle: 'BorderPay · Indonesian bank transfer & e-wallets',
        icon: IconQrcode,
        price: qris,
        available: Boolean(qris),
        unavailableNote: 'Not configured for this plan yet.',
      },
      {
        id: 'lemonsqueezy',
        label: 'Lemon Squeezy',
        subtitle: 'Card, PayPal, or Apple Pay',
        icon: IconCreditCard,
        price: ls,
        available: Boolean(ls && ls.variant_id),
        unavailableNote: 'Not configured for this plan yet.',
      },
      {
        id: 'solana_usdc',
        label: 'USDC (Solana)',
        subtitle: 'Pay with USDC on the Solana network',
        icon: IconCurrencySolana,
        price: offering.prices.solana_usdc,
        available: false,
        soon: true,
        unavailableNote: 'Coming soon',
      },
    ]
  }, [offering])

  const defaultChoice = useMemo<PaymentChoice>(() => {
    const first = options.find((o) => o.available)
    return first?.id ?? 'borderpay'
  }, [options])

  const [choice, setChoice] = useState<PaymentChoice | null>(null)
  const selected =
    choice && options.some((o) => o.id === choice && o.available) ? choice : defaultChoice

  if (!offering) return null

  const activeOption = options.find((o) => o.id === selected && o.available) ?? null
  const activePrice = activeOption?.price ?? null
  const allPrices = offering.plan.prices

  const moveSelection = (dir: 1 | -1) => {
    const enabled = options.filter((o) => o.available)
    if (enabled.length === 0) return
    const idx = enabled.findIndex((o) => o.id === selected)
    const next = enabled[(idx + dir + enabled.length) % enabled.length]
    if (next) setChoice(next.id)
  }

  const confirmLabel = () => {
    if (pending) return 'Opening checkout…'
    if (!activeOption || !activePrice) return 'Select a payment method'
    const formatted = formatPrice(effectivePriceAmount(activePrice), activePrice.currency, {
      trimWholeDecimals: true,
    })
    return `Pay ${formatted} with ${activeOption.label}`
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        if (!next) setChoice(null)
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose payment method</DialogTitle>
          <DialogDescription>
            {offering.plan.name} · {INTERVAL_LABEL[offering.interval]}
          </DialogDescription>
        </DialogHeader>

        <div
          role="radiogroup"
          tabIndex={-1}
          aria-label="Payment method"
          className="flex flex-col gap-2.5"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
              e.preventDefault()
              moveSelection(1)
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
              e.preventDefault()
              moveSelection(-1)
            }
          }}
        >
          {options.map((opt) => {
            const isSelected = selected === opt.id && opt.available
            const price = opt.price
            const effective = price ? effectivePriceAmount(price) : null
            const saving = price ? planSaving(price, allPrices) : null
            const offer =
              price && effective !== null
                ? planOffer(
                    price,
                    formatPrice(price.amount, price.currency, { trimWholeDecimals: true })
                  )
                : null

            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                aria-disabled={!opt.available}
                disabled={!opt.available || pending}
                onClick={() => opt.available && setChoice(opt.id)}
                className={cn(
                  'rounded-card flex min-h-[68px] w-full items-start gap-3 border p-3.5 text-left transition-colors duration-[120ms] motion-reduce:transition-none',
                  opt.available
                    ? isSelected
                      ? 'border-focus bg-card'
                      : 'bg-panel hover:bg-hover'
                    : 'bg-background text-muted-foreground'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-control border',
                    isSelected
                      ? 'border-focus bg-focus/10 text-focus'
                      : 'bg-background text-muted-foreground'
                  )}
                >
                  <opt.icon className="size-4.5" aria-hidden />
                </span>

                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-foreground text-sm font-semibold">{opt.label}</span>
                    {opt.soon && (
                      <span className="bg-card text-muted-foreground rounded-sm border px-1.5 py-px font-mono text-[10px] font-medium uppercase">
                        Soon
                      </span>
                    )}
                    {saving && saving.percent >= 1 && (
                      <span className="bg-good/15 text-good rounded-sm px-1.5 py-px font-mono text-[10px] font-medium tabular-nums">
                        Save {saving.percent}%
                      </span>
                    )}
                  </span>
                  <span className="text-muted-foreground text-xs">{opt.subtitle}</span>
                  {price && opt.available ? (
                    <span className="text-muted-foreground mt-0.5 text-[11px] first-letter:uppercase">
                      {offer ?? planTerms(price)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground mt-0.5 text-[11px]">
                      {opt.unavailableNote}
                    </span>
                  )}
                </span>

                <span className="flex shrink-0 flex-col items-end gap-1">
                  {price && effective !== null ? (
                    <>
                      <span className="text-foreground font-mono text-sm font-semibold tabular-nums">
                        {formatPrice(effective, price.currency, { trimWholeDecimals: true })}
                      </span>
                      {saving && (
                        <s className="text-muted-foreground font-mono text-[11px] tabular-nums">
                          {formatPrice(saving.was, price.currency, { trimWholeDecimals: true })}
                        </s>
                      )}
                    </>
                  ) : opt.soon ? (
                    <span className="text-muted-foreground font-mono text-xs">USDC</span>
                  ) : null}
                  {isSelected && (
                    <span className="text-focus inline-flex items-center gap-1 text-[11px] font-medium">
                      <IconCheck className="size-3.5" aria-hidden />
                      Selected
                    </span>
                  )}
                </span>
              </button>
            )
          })}
        </div>

        <DialogFooter className="pt-2">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!activePrice || pending}
            onClick={() => activePrice && onPay(activePrice)}
          >
            {confirmLabel()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
