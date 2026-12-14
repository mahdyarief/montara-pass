export namespace Models {
  export type User = import('@montara-pass/shared/api/models/user').User
  export type Session = import('@montara-pass/shared/api/models/user').Session
  export type Profile = import('@montara-pass/shared/api/models/user').Profile
  export type SignInData = import('@montara-pass/shared/api/models/user').SignInData
  export type TokenPair = import('@montara-pass/shared/api/models/user').TokenPair
  export type TotpSetup = import('@montara-pass/shared/api/models/user').TotpSetup
  export type Device = import('@montara-pass/shared/api/models/user').Device
  export type AccountPasskey = import('@montara-pass/shared/api/models/user').AccountPasskey
  export type PasskeyCeremony = import('@montara-pass/shared/api/models/user').PasskeyCeremony
  export type Activity = import('@montara-pass/shared/api/models/activity').Activity
  export type IPBlock = import('@montara-pass/shared/api/models/security').IPBlock
  /** How long a block by hand lasts. */
  export type IPBlockDuration = '1h' | '24h' | '7d' | 'never'
  export type Plan = import('./billing').Plan
  export type PlanPrice = import('./billing').PlanPrice
  export type PlanProvider = import('./billing').PlanProvider
  export type BillingInterval = import('./billing').BillingInterval
  export type PlanInput = import('./billing').PlanInput
  export type PlanPriceInput = import('./billing').PlanPriceInput
  export type StoreMode = import('./billing').StoreMode
  export type Customer = import('./billing').Customer
  export type Subscription = import('./billing').Subscription
  export type Purchase = import('./billing').Purchase
  export type Stats = import('./billing').Stats
  export type Revenue = import('./billing').Revenue
  export type Account = import('./billing').Account
}
