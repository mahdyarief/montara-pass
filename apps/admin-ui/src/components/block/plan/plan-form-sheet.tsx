import { checked } from '@montara-pass/shared/react/form'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'

import type { Models } from '@/lib/api/models'

import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAppForm } from '@/hooks/form'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

import { PlanFeaturesList } from './plan-features-list'
import {
  buildInitialPriceDrafts,
  type InlinePlanPriceDraft,
  inputToMinor,
  parseDiscountPercent,
  type ProviderPriceDraft,
  validatePriceDrafts,
} from './plan-price-drafts'
import { PlanPricingFields } from './plan-pricing-fields'

export { PlanPriceFormSheet } from './plan-price-form-sheet'

interface PlanFormSheetProps {
  onClose: () => void
  plan?: Models.Plan | null
  isSandboxMode: boolean
}

const PlanFormSchema = z
  .object({
    name: z.string().trim().min(1, 'Plan name is required.'),
    code: z
      .string()
      .trim()
      .refine(
        (v) => !v || /^[a-z0-9][a-z0-9_-]{0,63}$/.test(v),
        'Code must use lowercase letters, numbers, hyphens, or underscores.'
      ),
    description: z.string(),
    features: z.array(z.string()),
    isActive: z.boolean(),
    drafts: z.custom<InlinePlanPriceDraft[]>(),
  })
  .superRefine((val, ctx) => {
    if (Object.keys(validatePriceDrafts(val.drafts)).length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['drafts'],
        message: 'Fix invalid pricing fields.',
      })
    }
  })

export function PlanFormSheet({ onClose, plan, isSandboxMode }: PlanFormSheetProps) {
  const createPlan = useMutation(queries.plans.create())
  const updatePlan = useMutation(queries.plans.update())
  const createPrice = useMutation(queries.planPrices.create())
  const updatePrice = useMutation(queries.planPrices.update())
  const deletePrice = useMutation(queries.planPrices.remove())

  const busy =
    createPlan.isPending ||
    updatePlan.isPending ||
    createPrice.isPending ||
    updatePrice.isPending ||
    deletePrice.isPending

  const syncProvider = async (
    planId: string,
    interval: Models.BillingInterval,
    provider: 'borderpay' | 'lemonsqueezy',
    isPopular: boolean,
    draft: ProviderPriceDraft
  ) => {
    if (!draft.enabled && !draft.id) return
    if (!draft.enabled && draft.id) {
      await deletePrice.mutateAsync(draft.id)
      return
    }
    const currency = provider === 'borderpay' ? 'IDR' : 'USD'
    const amount = inputToMinor(draft.amount, currency)
    const discountPercent = parseDiscountPercent(draft.discountPercent) ?? 0
    if (amount === null) return

    const payload: Models.PlanPriceInput = {
      plan_id: planId,
      interval,
      provider,
      amount,
      discount_percent: discountPercent,
      currency,
      variant_id:
        provider === 'lemonsqueezy' && draft.variantId.trim() ? draft.variantId.trim() : null,
      active: draft.active,
      is_popular: isPopular,
      is_sandbox: isSandboxMode,
    }
    if (draft.id) {
      await updatePrice.mutateAsync({ id: draft.id, data: payload })
      return
    }
    await createPrice.mutateAsync(payload)
  }

  const form = useAppForm({
    defaultValues: {
      name: plan?.name ?? '',
      code: plan?.code ?? '',
      description: plan?.description ?? '',
      features: plan?.features ?? ([] as string[]),
      isActive: plan?.is_active ?? true,
      drafts: buildInitialPriceDrafts(plan?.prices ?? [], isSandboxMode),
    },
    validationLogic: checked,
    validators: { onDynamic: PlanFormSchema },
    onSubmit: async ({ value }) => {
      const trimmedName = value.name.trim()
      const trimmedCode = value.code.trim()

      try {
        const planPayload: Models.PlanInput = {
          ...(trimmedCode ? { code: trimmedCode } : {}),
          name: trimmedName,
          description: value.description.trim() || null,
          features: value.features.map((f) => f.trim()).filter(Boolean),
          is_active: value.isActive,
        }
        const saved = plan
          ? await updatePlan.mutateAsync({ id: plan.id, data: planPayload })
          : await createPlan.mutateAsync(planPayload)

        for (const draft of value.drafts) {
          await syncProvider(
            saved.id,
            draft.interval,
            'borderpay',
            draft.isPopular,
            draft.borderpay
          )
          await syncProvider(
            saved.id,
            draft.interval,
            'lemonsqueezy',
            draft.isPopular,
            draft.lemonsqueezy
          )
        }

        toast.success(plan ? `Plan ${trimmedName} updated.` : `Plan ${trimmedName} created.`)
        onClose()
      } catch (err) {
        toast.error(axiosErrorMessage(err))
      }
    },
  })

  return (
    <SimpleAlertScrollableDialogForm
      open
      onOpenChange={(next) => (!next ? onClose() : undefined)}
      title={plan ? `Edit ${plan.name}` : 'New plan'}
      description="Configure plan details, feature bullets, and QRIS or Lemon Squeezy pricing."
      size="xl"
      loading={busy}
      cancelText="Cancel"
      confirmText={plan ? 'Save changes' : 'Create plan'}
      busyText="Saving…"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField
          name="name"
          children={(field) => <field.TextField label="Plan name" required placeholder="Pro" />}
        />

        <form.AppField
          name="code"
          children={(field) => (
            <field.TextField
              label="Code"
              placeholder="Auto-generated from name"
              inputClassName="font-mono"
            />
          )}
        />
      </div>

      <form.AppField
        name="description"
        children={(field) => (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="plan-description" className="text-foreground text-label font-medium">
              Description
            </label>
            <Textarea
              id="plan-description"
              rows={2}
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
              onBlur={field.handleBlur}
              placeholder="Short summary shown alongside the plan."
            />
          </div>
        )}
      />

      <form.AppField
        name="features"
        children={(field) => (
          <PlanFeaturesList items={field.state.value} onChange={field.handleChange} />
        )}
      />

      <form.AppField
        name="drafts"
        children={(field) => (
          <PlanPricingFields
            drafts={field.state.value}
            onChange={field.handleChange}
            errors={
              field.state.meta.errors.length > 0
                ? validatePriceDrafts(field.state.value)
                : undefined
            }
          />
        )}
      />

      <form.AppField
        name="isActive"
        children={(field) => (
          <div className="flex items-center justify-between gap-4 rounded-card border p-4">
            <div>
              <label htmlFor="plan-active" className="text-foreground text-body font-medium">
                On offer
              </label>
              <p className="text-muted-foreground text-xs">
                Inactive plans stay visible to admins but are hidden from customer billing pages.
              </p>
            </div>
            <Switch
              id="plan-active"
              checked={field.state.value}
              onCheckedChange={field.handleChange}
            />
          </div>
        )}
      />
    </SimpleAlertScrollableDialogForm>
  )
}
