import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import type { Models } from '@/lib/api/models'

import SimpleAlertScrollableDialogForm from '@/components/block/common/simple-alert-scrollable-dialog-form'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { axiosErrorMessage } from '@/lib/api/axios-error'
import { queries } from '@/lib/api/queries'

import { PlanFeaturesList } from './plan-features-list'
import {
  buildInitialPriceDrafts,
  type InlinePlanPriceDraft,
  inputToMinor,
  parseDiscountPercent,
  type ProviderPriceDraft,
} from './plan-price-drafts'
import { PlanPricingFields, type PriceFieldErrors } from './plan-pricing-fields'

export { PlanPriceFormSheet } from './plan-price-form-sheet'

interface PlanFormSheetProps {
  onClose: () => void
  plan?: Models.Plan | null
  isSandboxMode: boolean
}

export function PlanFormSheet({ onClose, plan, isSandboxMode }: PlanFormSheetProps) {
  const createPlan = useMutation(queries.plans.create())
  const updatePlan = useMutation(queries.plans.update())
  const createPrice = useMutation(queries.planPrices.create())
  const updatePrice = useMutation(queries.planPrices.update())
  const deletePrice = useMutation(queries.planPrices.remove())

  const [name, setName] = useState(plan?.name ?? '')
  const [code, setCode] = useState(plan?.code ?? '')
  const [description, setDescription] = useState(plan?.description ?? '')
  const [features, setFeatures] = useState<string[]>(plan?.features ?? [])
  const [isActive, setIsActive] = useState(plan?.is_active ?? true)
  const [drafts, setDrafts] = useState<InlinePlanPriceDraft[]>(() =>
    buildInitialPriceDrafts(plan?.prices ?? [], isSandboxMode)
  )
  const [nameError, setNameError] = useState('')
  const [codeError, setCodeError] = useState('')
  const [priceErrors, setPriceErrors] = useState<PriceFieldErrors>({})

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

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedName = name.trim()
    const trimmedCode = code.trim()
    if (!trimmedName) {
      setNameError('Plan name is required.')
      return
    }
    setNameError('')

    if (trimmedCode && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(trimmedCode)) {
      setCodeError('Code must use lowercase letters, numbers, hyphens, or underscores.')
      return
    }
    setCodeError('')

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
    if (Object.keys(nextErrors).length > 0) {
      setPriceErrors(nextErrors)
      return
    }
    setPriceErrors({})

    try {
      const planPayload: Models.PlanInput = {
        ...(trimmedCode ? { code: trimmedCode } : {}),
        name: trimmedName,
        description: description.trim() || null,
        features: features.map((f) => f.trim()).filter(Boolean),
        is_active: isActive,
      }
      const saved = plan
        ? await updatePlan.mutateAsync({ id: plan.id, data: planPayload })
        : await createPlan.mutateAsync(planPayload)

      for (const draft of drafts) {
        await syncProvider(saved.id, draft.interval, 'borderpay', draft.isPopular, draft.borderpay)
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
  }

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
      onSubmit={(e) => void handleSubmit(e)}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="plan-name" className="text-foreground text-label font-medium">
            Plan name <span className="text-danger">*</span>
          </label>
          <input
            id="plan-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              if (nameError) setNameError('')
            }}
            placeholder="Pro"
            aria-invalid={nameError ? true : undefined}
            className="field-box bg-field text-body placeholder:text-muted-foreground h-10 w-full rounded-control px-3 outline-none"
          />
          {nameError && (
            <p role="alert" className="text-danger text-meta">
              {nameError}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="plan-code" className="text-foreground text-label font-medium">
            Code
          </label>
          <input
            id="plan-code"
            type="text"
            value={code}
            onChange={(e) => {
              setCode(e.target.value)
              if (codeError) setCodeError('')
            }}
            placeholder="Auto-generated from name"
            aria-invalid={codeError ? true : undefined}
            className="field-box bg-field text-body placeholder:text-muted-foreground h-10 w-full rounded-control px-3 font-mono outline-none"
          />
          {codeError && (
            <p role="alert" className="text-danger text-meta">
              {codeError}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="plan-description" className="text-foreground text-label font-medium">
          Description
        </label>
        <Textarea
          id="plan-description"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Short summary shown alongside the plan."
        />
      </div>

      <PlanFeaturesList items={features} onChange={setFeatures} />

      <PlanPricingFields
        drafts={drafts}
        onChange={(next) => {
          setDrafts(next)
          if (Object.keys(priceErrors).length > 0) setPriceErrors({})
        }}
        errors={priceErrors}
      />

      <div className="flex items-center justify-between gap-4 rounded-card border p-4">
        <div>
          <label htmlFor="plan-active" className="text-foreground text-body font-medium">
            On offer
          </label>
          <p className="text-muted-foreground text-xs">
            Inactive plans stay visible to admins but are hidden from customer billing pages.
          </p>
        </div>
        <Switch id="plan-active" checked={isActive} onCheckedChange={setIsActive} />
      </div>
    </SimpleAlertScrollableDialogForm>
  )
}
