import { queryOptions } from '@tanstack/react-query'

import { services } from '../services'

export const PROFILE_QUERY_KEY = 'profile'

/** The signed-in user and their session. */
const profile = () =>
  queryOptions({
    queryKey: [PROFILE_QUERY_KEY],
    // A 401 means "not signed in"; retrying only delays the redirect.
    retry: false,
    queryFn: async () => {
      const res = await services.auth.me()
      return res.data
    },
  })

/** The redirect sign-ins the server offers; they change only with its config. */
const signInOptions = () =>
  queryOptions({
    queryKey: ['sign-in-options'],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const res = await services.auth.signInOptions()
      return res.data
    },
  })

export const authQueries = {
  profile,
  signInOptions,
} as const
