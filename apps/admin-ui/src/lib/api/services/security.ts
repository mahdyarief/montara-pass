import type {
  ActivityResources,
  IPBlockResources,
  PasskeyResources,
  SessionResources,
} from './types/security'

import { api } from '../client-fetch'

export const passkeyServices: PasskeyResources = {
  list: () => api.get('/api/v1/passkeys'),
  registerBegin: (password) => api.post('/api/v1/passkeys/register/begin', { password }),
  registerFinish: (body) => api.post('/api/v1/passkeys/register/finish', body),
  remove: (id) => api.delete(`/api/v1/passkeys/${id}`),
}

export const sessionServices: SessionResources = {
  list: () => api.get('/api/v1/sessions'),
  revoke: (id) => api.delete(`/api/v1/sessions/${id}`),
  revokeOthers: () => api.delete('/api/v1/sessions'),
}

export const activityServices: ActivityResources = {
  list: (params) => api.get('/api/v1/activity', { params }),
}

export const ipBlockServices: IPBlockResources = {
  list: (params) => api.get('/api/v1/ip-blocks', { params }),
  create: (body) => api.post('/api/v1/ip-blocks', body),
  lift: (id) => api.delete(`/api/v1/ip-blocks/${id}`),
}
