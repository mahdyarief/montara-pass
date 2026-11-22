import type { AxiosItemResponse, AxiosListResponse } from '@/types/api'

import type { PaginateDto } from '../../dtos/paginate'
import type { Models } from '../../models'

/** The passkeys on the signed-in account. */
export type PasskeyResources = {
  list: () => Promise<AxiosItemResponse<Models.AccountPasskey[]>>
  /** Takes the account password. */
  registerBegin: (password: string) => Promise<AxiosItemResponse<Models.PasskeyCeremony>>
  registerFinish: (body: {
    ceremony: string
    name: string
    credential: unknown
  }) => Promise<AxiosItemResponse<Models.AccountPasskey>>
  remove: (id: string) => Promise<AxiosItemResponse<unknown>>
}

/** The signed-in account's sessions. The current one cannot be revoked: that is signing out. */
export type SessionResources = {
  list: () => Promise<AxiosItemResponse<Models.Device[]>>
  revoke: (id: string) => Promise<AxiosItemResponse<{ revoked: number }>>
  /** Every session but the current one. */
  revokeOthers: () => Promise<AxiosItemResponse<{ revoked: number }>>
}

/** The signed-in account's activity log, newest first, kept 90 days. */
export type ActivityResources = {
  list: (params: PaginateDto) => Promise<AxiosListResponse<Models.Activity>>
}

/** The API's blocked IPs (super user only). */
export type IPBlockResources = {
  list: (
    params: PaginateDto & { status?: Models.IPBlock['status']; search?: string }
  ) => Promise<AxiosListResponse<Models.IPBlock>>
  create: (body: {
    ip: string
    reason?: string
    duration: Models.IPBlockDuration
  }) => Promise<AxiosItemResponse<Models.IPBlock>>
  /** Lifts a block at once. */
  lift: (id: string) => Promise<AxiosItemResponse<Models.IPBlock>>
}
