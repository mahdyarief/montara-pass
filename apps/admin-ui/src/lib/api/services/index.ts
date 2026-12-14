import { authServices } from './auth'
import {
  planPriceServices,
  planServices,
  purchaseServices,
  statsServices,
  subscriptionServices,
  userServices,
} from './billing'
import { activityServices, ipBlockServices, passkeyServices, sessionServices } from './security'

export const services = {
  auth: authServices,
  plans: planServices,
  planPrices: planPriceServices,
  subscriptions: subscriptionServices,
  purchases: purchaseServices,
  stats: statsServices,
  users: userServices,
  passkeys: passkeyServices,
  sessions: sessionServices,
  activity: activityServices,
  ipBlocks: ipBlockServices,
} as const
