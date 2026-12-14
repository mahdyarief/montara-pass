import { authQueries } from './auth'
import {
  planPriceQueries,
  planQueries,
  purchaseQueries,
  statsQueries,
  subscriptionQueries,
  userQueries,
} from './billing'
import { activityQueries, ipBlockQueries, passkeyQueries, sessionQueries } from './security'

export const queries = {
  auth: authQueries,
  plans: planQueries,
  planPrices: planPriceQueries,
  subscriptions: subscriptionQueries,
  purchases: purchaseQueries,
  stats: statsQueries,
  users: userQueries,
  passkeys: passkeyQueries,
  sessions: sessionQueries,
  activity: activityQueries,
  ipBlocks: ipBlockQueries,
} as const
