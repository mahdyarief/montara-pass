import { ItemEditFieldsSchema, ItemFormSchema } from '@montara-pass/shared/api/dtos/vault/schema'
import { optionalString } from '@montara-pass/shared/validation'
import z from 'zod'

import { originOf, serverAllowed } from './origin'

// The schemas of the extension's own forms. Sign-in, unlock, sharing and the
// item form use the web app's, so both check the same things in the same
// words (apps/web-ui/src/lib/api/dtos).

/** `bun run watch`: the API and the web app run apart, each with its own URL. */
const DEV = import.meta.env.MODE === 'development'

const NOT_A_URL = DEV
  ? 'Enter an http(s) URL, like https://vault.example.com'
  : 'Enter an https URL, like https://vault.example.com'
const NOT_HTTPS =
  'The server must use https: over http the account password and the session would cross the network unencrypted. Only a server on this computer (localhost) may use http.'

/**
 * Where the extension finds its server: the API's URL and the web app's, asked
 * for when it is self-hosted or, in a development build, in dev mode.
 */
export const ServerFormSchema = z
  .object({
    selfHosted: z.boolean(),
    devMode: z.boolean(),
    apiUrl: z.string(),
    appUrl: z.string(),
  })
  .superRefine((value, ctx) => {
    const dev = DEV && value.devMode
    if (dev || value.selfHosted) {
      const origin = originOf(value.apiUrl)
      if (!origin) ctx.addIssue({ code: 'custom', path: ['apiUrl'], message: NOT_A_URL })
      else if (!serverAllowed(origin)) {
        ctx.addIssue({ code: 'custom', path: ['apiUrl'], message: NOT_HTTPS })
      }
    }
    if (dev || value.selfHosted) {
      const appOrigin = originOf(value.appUrl)
      if (!appOrigin) {
        ctx.addIssue({ code: 'custom', path: ['appUrl'], message: NOT_A_URL })
      } else if (!serverAllowed(appOrigin)) {
        ctx.addIssue({ code: 'custom', path: ['appUrl'], message: NOT_HTTPS })
      }
    }
  })

/** The popup's short form for a login: the item form without type, folder and notes. */
export const AddLoginFormSchema = ItemFormSchema.pick({
  name: true,
  url: true,
  username: true,
  password: true,
})

export type AddLoginFormDto = z.infer<typeof AddLoginFormSchema>

// The item form with its Visible switch is the web app's own, as the other
// shared schemas are.
export {
  ItemEditFormSchema,
  type ItemEditFormDto,
} from '@montara-pass/shared/api/dtos/vault/schema'

/** The save prompt: the password is the page's, only the username can be put right. */
export const SaveLoginFormSchema = z.object({
  username: optionalString('username'),
})

export type SaveLoginFormDto = z.infer<typeof SaveLoginFormSchema>

/**
 * The save prompt for a contact or a card: its name and the fields the page
 * sent, put right. A card's number is the page's.
 */
export const SaveDetailsFormSchema = ItemEditFieldsSchema.pick({
  name: true,
  contact: true,
  card: true,
})

export type SaveDetailsFormDto = z.infer<typeof SaveDetailsFormSchema>
