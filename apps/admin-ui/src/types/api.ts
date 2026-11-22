import type {
  ApiDeleteResponse,
  ApiItemResponse,
  ApiListResponse,
} from '@montara-pass/shared/types/api'
import type { AxiosResponse } from 'axios'

export enum HTTP_METHOD {
  GET,
  POST,
  PUT,
  PATCH,
  DELETE,
}

export type API_METHOD_MAP = {
  [HTTP_METHOD.GET]: 'list' | 'get'
  [HTTP_METHOD.POST]: 'store'
  [HTTP_METHOD.PUT]: 'update'
  [HTTP_METHOD.PATCH]: 'edit'
  [HTTP_METHOD.DELETE]: 'delete'
}

export type AxiosListResponse<TData> = AxiosResponse<ApiListResponse<TData>>
export type AxiosItemResponse<TData> = AxiosResponse<ApiItemResponse<TData>>
export type AxiosDeleteResponse = AxiosResponse<ApiDeleteResponse>

export type ResourceMethods<TData> = {
  list: (params?: Record<string, unknown>) => Promise<AxiosListResponse<TData>>
  get: (id: string | number) => Promise<AxiosItemResponse<TData>>
  store: (data?: Record<string, unknown>) => Promise<AxiosItemResponse<TData>>
  edit: (id: string | number, data?: Record<string, unknown>) => Promise<AxiosItemResponse<TData>>
  update: (id: string | number, data?: Record<string, unknown>) => Promise<AxiosItemResponse<TData>>
  delete: (id: string | number) => Promise<AxiosDeleteResponse>
}

export type Resources<TMethods extends readonly HTTP_METHOD[], TData> = Pick<
  ResourceMethods<TData>,
  API_METHOD_MAP[TMethods[number]]
>
