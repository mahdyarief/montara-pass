import { checked } from '@montara-pass/shared/react/form'
import { useSelector } from '@tanstack/react-form'
import { useMutation } from '@tanstack/react-query'
import { useMemo } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import type { Models } from '@/lib/api/models'

import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { Checkbox } from '@/components/ui/checkbox'
import { useAppForm } from '@/hooks/form'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

import {
  formatDiscountInput,
  formatPriceInput,
  inputToMinor,
  minorToInput,
  parseDiscountPercent,
} from './plan-price-drafts'
import { PriceAmountInput } from './price-amount-input'

interface PlanPriceFormSheetProps {
  onClose: () => void
  plans: Models.Plan[]
  planId?: string | null
  price?: Models.PlanPrice | null
  isSandboxMode: boolean
}

const INTERVAL_OPTIONS: { label: string; value: Models.BillingInterval }[] = [
  { label: 'Monthly', value: 'monthly' },
  { label: 'Yearly', value: 'yearly' },
  { label: 'One-time', value: 'one_time' },
]

const PROVIDER_OPTIONS: { label: string; value: 'borderpay' | 'lemonsqueezy' }[] = [
  { label: 'QRIS · BorderPay (IDR)', value: 'borderpay' },
  { label: 'Lemon Squeezy (USD)', value: 'lemonsqueezy' },
]

const PlanPriceFormSchema = z
  .object({
    planId: z.string().min(1, 'Please select a plan.'),
    interval: z.enum(['monthly', 'yearly', 'one_time']),
    provider: z.enum(['borderpay', 'lemonsqueezy']),
    amount: z.string(),
    discountPercent: z.string(),
    variantId: z.string(),
    active: z.boolean(),
    isPopular: z.boolean(),
  })
  .superRefine((val, ctx) => {
    const currency = val.provider === 'borderpay' ? 'IDR' : 'USD'
    if (inputToMinor(val.amount, currency) === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['amount'],
        message: 'Enter a valid price amount.',
      })
    }
    if (parseDiscountPercent(val.discountPercent) === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountPercent'],
        message: 'Discount must be a whole number from 0 to 100.',
      })
    }
    if (
      val.provider === 'lemonsqueezy' &&
      val.variantId.trim() &&
      !/^[0-9]{1,20}$/.test(val.variantId.trim())
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['variantId'],
        message: 'Variant ID must contain digits only.',
      })
    }
  })

function fieldErrorMessage(errors: unknown[]): string | undefined {
  const first = errors[0]
  if (!first) return undefined
  if (typeof first === 'string') return first
  if (typeof first === 'object' && 'message' in first && typeof first.message === 'string') {
    return first.message
  }
  return undefined
}

export function PlanPriceFormSheet({
  onClose,
  plans,
  planId,
  price,
  isSandboxMode,
}: PlanPriceFormSheetProps) {
  const createPrice = useMutation(queries.planPrices.create())
  const updatePrice = useMutation(queries.planPrices.update())

  const planOptions = useMemo(() => plans.map((p) => ({ label: p.name, value: p.id })), [plans])

  const form = useAppForm({
    defaultValues: {
      planId: price?.plan_id ?? planId ?? plans[0]?.id ?? '',
      interval: (price?.interval ?? 'monthly') as Models.BillingInterval,
      provider: (price?.provider === 'lemonsqueezy' ? 'lemonsqueezy' : 'borderpay') as
        | 'borderpay'
        | 'lemonsqueezy',
      amount: price ? minorToInput(price.amount, price.currency) : '',
      discountPercent: price && price.discount_percent > 0 ? String(price.discount_percent) : '',
      variantId: price?.variant_id ?? '',
      active: price?.active ?? true,
      isPopular: price?.is_popular ?? false,
    },
    validationLogic: checked,
    validators: { onDynamic: PlanPriceFormSchema },
    onSubmit: async ({ value }) => {
      const currency = value.provider === 'borderpay' ? 'IDR' : 'USD'
      const minor = inputToMinor(value.amount, currency)
      const discount = parseDiscountPercent(value.discountPercent)
      if (minor === null || discount === null) return

      try {
        const payload: Models.PlanPriceInput = {
          plan_id: value.planId,
          interval: value.interval,
          provider: value.provider,
          amount: minor,
          discount_percent: discount,
          currency,
          variant_id:
            value.provider === 'lemonsqueezy' && value.variantId.trim()
              ? value.variantId.trim()
              : null,
          active: value.active,
          is_popular: value.isPopular,
          is_sandbox: price ? price.is_sandbox : isSandboxMode,
        }
        if (price) {
          await updatePrice.mutateAsync({ id: price.id, data: payload })
          toast.success('Plan price updated.')
        } else {
          await createPrice.mutateAsync(payload)
          toast.success('Plan price added.')
        }
        onClose()
      } catch (err) {
        toast.error(axiosErrorMessage(err))
      }
    },
  })

  const provider = useSelector(form.store, (state) => state.values.provider)
  const currency = provider === 'borderpay' ? 'IDR' : 'USD'
  const busy = createPrice.isPending || updatePrice.isPending

  return (
    <SimpleAlertScrollableDialogForm
      open
      onOpenChange={(next) => (!next ? onClose() : undefined)}
      title={price ? 'Edit price' : 'Add price'}
      description="Set a billing cycle and payment method price for this plan."
      size="md"
      loading={busy}
      cancelText="Cancel"
      confirmText={price ? 'Save changes' : 'Add price'}
      busyText="Saving…"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppField
        name="planId"
        children={(field) => (
          <field.SelectField
            label="Plan"
            required
            disabled={Boolean(planId && !price)}
            options={planOptions}
            placeholder="Select a plan"
          />
        )}
      />

      <div className="grid grid-cols-2 gap-3">
        <form.AppField
          name="interval"
          children={(field) => (
            <field.SelectField label="Billing cycle" options={INTERVAL_OPTIONS} />
          )}
        />

        <form.AppField
          name="provider"
          children={(field) => (
            <field.SelectField
              label="Payment method"
              options={PROVIDER_OPTIONS}
              onSelect={(nextProvider) => {
                form.setFieldValue('amount', (prev) => {
                  if (nextProvider === 'borderpay') {
                    return formatPriceInput(prev.split('.')[0] ?? '', 'IDR')
                  }
                  return formatPriceInput(prev.replaceAll('.', ''), 'USD')
                })
              }}
            />
          )}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <form.AppField
          name="amount"
          children={(field) => {
            const err = fieldErrorMessage(field.state.meta.errors)
            return (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="price-amount" className="text-foreground text-label font-medium">
                  Price ({currency}) <span className="text-danger">*</span>
                </label>
                <PriceAmountInput
                  id="price-amount"
                  currency={currency}
                  value={field.state.value}
                  aria-invalid={err ? true : undefined}
                  onChange={(val) => field.handleChange(val)}
                  placeholder={currency === 'IDR' ? '250.000' : '25'}
                  className="h-10 px-3"
                />
                {err && (
                  <p role="alert" className="text-danger text-meta">
                    {err}
                  </p>
                )}
              </div>
            )
          }}
        />

        <form.AppField
          name="discountPercent"
          children={(field) => {
            const err = fieldErrorMessage(field.state.meta.errors)
            return (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="price-discount" className="text-foreground text-label font-medium">
                  Discount %
                </label>
                <input
                  id="price-discount"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={field.state.value}
                  aria-invalid={err ? true : undefined}
                  onChange={(e) => field.handleChange(formatDiscountInput(e.target.value))}
                  onBlur={field.handleBlur}
                  placeholder="0"
                  className="field-box bg-field text-body placeholder:text-muted-foreground h-10 w-full rounded-control px-3 font-mono tabular-nums outline-none"
                />
                {err && (
                  <p role="alert" className="text-danger text-meta">
                    {err}
                  </p>
                )}
              </div>
            )
          }}
        />
      </div>

      {provider === 'lemonsqueezy' && (
        <form.AppField
          name="variantId"
          children={(field) => {
            const err = fieldErrorMessage(field.state.meta.errors)
            return (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="price-variant" className="text-foreground text-label font-medium">
                  Lemon Squeezy Variant ID
                </label>
                <input
                  id="price-variant"
                  type="text"
                  inputMode="numeric"
                  value={field.state.value}
                  aria-invalid={err ? true : undefined}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  placeholder="Optional until catalog sync"
                  className="field-box bg-field text-body placeholder:text-muted-foreground h-10 w-full rounded-control px-3 font-mono outline-none"
                />
                {err && (
                  <p role="alert" className="text-danger text-meta">
                    {err}
                  </p>
                )}
              </div>
            )
          }}
        />
      )}

      <div className="space-y-3 rounded-card border p-3.5">
        <form.AppField
          name="active"
          children={(field) => (
            <label
              htmlFor="price-active"
              className="text-foreground flex items-center gap-2 text-xs"
            >
              <Checkbox
                id="price-active"
                checked={field.state.value}
                onCheckedChange={(v) => field.handleChange(v === true)}
              />
              <span>On offer</span>
            </label>
          )}
        />
        <form.AppField
          name="isPopular"
          children={(field) => (
            <label
              htmlFor="price-popular"
              className="text-foreground flex items-center gap-2 text-xs"
            >
              <Checkbox
                id="price-popular"
                checked={field.state.value}
                onCheckedChange={(v) => field.handleChange(v === true)}
              />
              <span>Highlight as popular</span>
            </label>
          )}
        />
      </div>
    </SimpleAlertScrollableDialogForm>
  )
}
