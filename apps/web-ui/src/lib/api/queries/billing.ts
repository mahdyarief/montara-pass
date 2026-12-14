import { mutationOptions, queryOptions } from '@tanstack/react-query'

import { services } from '../services'

const BILLING_QUERY_KEY = 'billing'

const plans = () =>
  queryOptions({
    queryKey: [BILLING_QUERY_KEY, 'plans'],
    queryFn: async () => (await services.billing.plans()).data,
  })

const overview = () =>
  queryOptions({
    queryKey: [BILLING_QUERY_KEY, 'overview'],
    queryFn: async () => (await services.billing.overview()).data,
  })

const checkout = (start: (planPriceId: string) => Promise<{ checkout_url: string | null }>) =>
  mutationOptions({
    mutationFn: start,
    onSuccess: ({ checkout_url }) => {
      if (checkout_url) window.location.assign(checkout_url)
    },
  })

const subscribe = () =>
  checkout(async (planPriceId) => (await services.billing.subscribe(planPriceId)).data)

const buy = () => checkout(async (planPriceId) => (await services.billing.buy(planPriceId)).data)

/** Opens the customer portal; its link is signed for a short while, so it is asked for on click. */
const portal = () =>
  mutationOptions({
    mutationFn: async () => (await services.billing.portal()).data,
    onSuccess: ({ url }) => window.location.assign(url),
  })

export const billingQueries = { plans, overview, subscribe, buy, portal } as const
