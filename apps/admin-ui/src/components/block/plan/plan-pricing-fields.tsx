import type { Models } from '@/lib/api/models'

import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'

import type { InlinePlanPriceDraft, ProviderPriceDraft } from './plan-price-drafts'

const INTERVAL_META: Record<Models.BillingInterval, { label: string; hint: string }> = {
  monthly: { label: 'Monthly', hint: 'Recurring bill every month' },
  yearly: { label: 'Yearly', hint: 'Recurring bill every year' },
  one_time: { label: 'One-time', hint: 'Single payment without renewal' },
}

export type PriceFieldErrors = Partial<
  Record<`${Models.BillingInterval}.${'borderpay' | 'lemonsqueezy'}`, string>
>

function patchDraft(
  drafts: InlinePlanPriceDraft[],
  interval: Models.BillingInterval,
  patch: Partial<InlinePlanPriceDraft>
): InlinePlanPriceDraft[] {
  return drafts.map((d) => (d.interval === interval ? { ...d, ...patch } : d))
}

function patchProvider(
  drafts: InlinePlanPriceDraft[],
  interval: Models.BillingInterval,
  provider: 'borderpay' | 'lemonsqueezy',
  patch: Partial<ProviderPriceDraft>
): InlinePlanPriceDraft[] {
  return drafts.map((d) =>
    d.interval === interval ? { ...d, [provider]: { ...d[provider], ...patch } } : d
  )
}

interface PlanPricingFieldsProps {
  drafts: InlinePlanPriceDraft[]
  onChange: (drafts: InlinePlanPriceDraft[]) => void
  errors?: PriceFieldErrors
}

export function PlanPricingFields({ drafts, onChange, errors }: PlanPricingFieldsProps) {
  return (
    <div className="space-y-3 rounded-card border p-4">
      <div className="space-y-0.5">
        <p className="text-foreground text-body font-semibold">Pricing &amp; payment methods</p>
        <p className="text-muted-foreground text-xs">
          Enable QRIS (IDR) and/or Lemon Squeezy (USD) per billing cycle. USDC on Solana is coming
          soon.
        </p>
      </div>

      <div className="space-y-3">
        {drafts.map((draft) => {
          const meta = INTERVAL_META[draft.interval]
          const bpErr = errors?.[`${draft.interval}.borderpay`]
          const lsErr = errors?.[`${draft.interval}.lemonsqueezy`]
          const anyEnabled = draft.borderpay.enabled || draft.lemonsqueezy.enabled

          return (
            <div key={draft.interval} className="bg-card space-y-3 rounded-row border p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-foreground text-body font-semibold">{meta.label}</p>
                  <p className="text-muted-foreground text-xs">{meta.hint}</p>
                </div>
                {anyEnabled && (
                  <label
                    htmlFor={`popular-${draft.interval}`}
                    className="text-foreground flex items-center gap-2 text-xs font-medium"
                  >
                    <Checkbox
                      id={`popular-${draft.interval}`}
                      checked={draft.isPopular}
                      onCheckedChange={(checked) =>
                        onChange(
                          patchDraft(drafts, draft.interval, { isPopular: checked === true })
                        )
                      }
                    />
                    <span>Highlight as popular</span>
                  </label>
                )}
              </div>

              <div className="grid gap-2.5 md:grid-cols-2">
                {/* BorderPay QRIS (IDR) */}
                <div className="bg-panel space-y-2.5 rounded-control border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-foreground text-meta font-semibold">QRIS (BorderPay)</p>
                      <p className="text-muted-foreground font-mono text-micro uppercase">IDR</p>
                    </div>
                    <Switch
                      id={`bp-enable-${draft.interval}`}
                      checked={draft.borderpay.enabled}
                      onCheckedChange={(checked) =>
                        onChange(
                          patchProvider(drafts, draft.interval, 'borderpay', { enabled: checked })
                        )
                      }
                      aria-label={`Enable ${meta.label} QRIS price`}
                    />
                  </div>

                  {draft.borderpay.enabled && (
                    <div className="space-y-2.5 border-t pt-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`bp-amount-${draft.interval}`}
                            className="text-foreground text-label font-medium"
                          >
                            Price (Rp)
                          </label>
                          <input
                            id={`bp-amount-${draft.interval}`}
                            type="text"
                            inputMode="numeric"
                            value={draft.borderpay.amount}
                            aria-invalid={bpErr ? true : undefined}
                            onChange={(e) =>
                              onChange(
                                patchProvider(drafts, draft.interval, 'borderpay', {
                                  amount: e.target.value,
                                })
                              )
                            }
                            placeholder="250000"
                            className="field-box bg-field text-body placeholder:text-muted-foreground h-9 w-full rounded-control px-2.5 font-mono outline-none"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`bp-discount-${draft.interval}`}
                            className="text-foreground text-label font-medium"
                          >
                            Discount %
                          </label>
                          <input
                            id={`bp-discount-${draft.interval}`}
                            type="text"
                            inputMode="numeric"
                            value={draft.borderpay.discountPercent}
                            onChange={(e) =>
                              onChange(
                                patchProvider(drafts, draft.interval, 'borderpay', {
                                  discountPercent: e.target.value,
                                })
                              )
                            }
                            placeholder="0"
                            className="field-box bg-field text-body placeholder:text-muted-foreground h-9 w-full rounded-control px-2.5 font-mono outline-none"
                          />
                        </div>
                      </div>
                      {bpErr && (
                        <p role="alert" className="text-danger text-xs">
                          {bpErr}
                        </p>
                      )}
                      <label
                        htmlFor={`bp-active-${draft.interval}`}
                        className="text-foreground flex items-center gap-2 text-xs"
                      >
                        <Checkbox
                          id={`bp-active-${draft.interval}`}
                          checked={draft.borderpay.active}
                          onCheckedChange={(checked) =>
                            onChange(
                              patchProvider(drafts, draft.interval, 'borderpay', {
                                active: checked === true,
                              })
                            )
                          }
                        />
                        <span>On offer</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Lemon Squeezy (USD) */}
                <div className="bg-panel space-y-2.5 rounded-control border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-foreground text-meta font-semibold">Lemon Squeezy</p>
                      <p className="text-muted-foreground font-mono text-micro uppercase">USD</p>
                    </div>
                    <Switch
                      id={`ls-enable-${draft.interval}`}
                      checked={draft.lemonsqueezy.enabled}
                      onCheckedChange={(checked) =>
                        onChange(
                          patchProvider(drafts, draft.interval, 'lemonsqueezy', {
                            enabled: checked,
                          })
                        )
                      }
                      aria-label={`Enable ${meta.label} Lemon Squeezy price`}
                    />
                  </div>

                  {draft.lemonsqueezy.enabled && (
                    <div className="space-y-2.5 border-t pt-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`ls-amount-${draft.interval}`}
                            className="text-foreground text-label font-medium"
                          >
                            Price (USD)
                          </label>
                          <input
                            id={`ls-amount-${draft.interval}`}
                            type="text"
                            inputMode="decimal"
                            value={draft.lemonsqueezy.amount}
                            aria-invalid={lsErr ? true : undefined}
                            onChange={(e) =>
                              onChange(
                                patchProvider(drafts, draft.interval, 'lemonsqueezy', {
                                  amount: e.target.value,
                                })
                              )
                            }
                            placeholder="25"
                            className="field-box bg-field text-body placeholder:text-muted-foreground h-9 w-full rounded-control px-2.5 font-mono outline-none"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`ls-discount-${draft.interval}`}
                            className="text-foreground text-label font-medium"
                          >
                            Discount %
                          </label>
                          <input
                            id={`ls-discount-${draft.interval}`}
                            type="text"
                            inputMode="numeric"
                            value={draft.lemonsqueezy.discountPercent}
                            onChange={(e) =>
                              onChange(
                                patchProvider(drafts, draft.interval, 'lemonsqueezy', {
                                  discountPercent: e.target.value,
                                })
                              )
                            }
                            placeholder="0"
                            className="field-box bg-field text-body placeholder:text-muted-foreground h-9 w-full rounded-control px-2.5 font-mono outline-none"
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor={`ls-variant-${draft.interval}`}
                          className="text-foreground text-label font-medium"
                        >
                          Lemon Squeezy Variant ID
                        </label>
                        <input
                          id={`ls-variant-${draft.interval}`}
                          type="text"
                          inputMode="numeric"
                          value={draft.lemonsqueezy.variantId}
                          onChange={(e) =>
                            onChange(
                              patchProvider(drafts, draft.interval, 'lemonsqueezy', {
                                variantId: e.target.value,
                              })
                            )
                          }
                          placeholder="Optional until catalog sync"
                          className="field-box bg-field text-body placeholder:text-muted-foreground h-9 w-full rounded-control px-2.5 font-mono outline-none"
                        />
                      </div>
                      {lsErr && (
                        <p role="alert" className="text-danger text-xs">
                          {lsErr}
                        </p>
                      )}
                      <label
                        htmlFor={`ls-active-${draft.interval}`}
                        className="text-foreground flex items-center gap-2 text-xs"
                      >
                        <Checkbox
                          id={`ls-active-${draft.interval}`}
                          checked={draft.lemonsqueezy.active}
                          onCheckedChange={(checked) =>
                            onChange(
                              patchProvider(drafts, draft.interval, 'lemonsqueezy', {
                                active: checked === true,
                              })
                            )
                          }
                        />
                        <span>On offer</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
