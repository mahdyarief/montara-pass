import { AUTO_LOCK_MINUTES } from '@montara-pass/shared/constants/vault'

import {
  currentTokenSub,
  jwtSub,
  lockVault,
  VAULT_SESSION_KEY,
  type StoredVaultSession,
} from './session'
import { getSettings, SETTINGS_KEY, TOKENS_KEY } from './storage'

const statusKey = 'desktopStatus'
const host = 'com.montara.pass'

async function session(): Promise<StoredVaultSession | undefined> {
  return (await chrome.storage.session.get(VAULT_SESSION_KEY))[VAULT_SESSION_KEY] as
    | StoredVaultSession
    | undefined
}

async function scope() {
  const { apiUrl, appUrl } = await getSettings()
  const sub = await currentTokenSub()
  return sub && JSON.stringify([apiUrl, appUrl, sub])
}

// Only the background owns the native port. Losing that port invalidates
// shared sessions, including after an unexpected service worker restart.
export function startDesktop() {
  let port: chrome.runtime.Port | undefined
  let epoch = 0
  let bound: string | null = null
  let publicKey = ''
  let queue = Promise.resolve()
  function enqueue(action: () => Promise<void>) {
    queue = queue.then(action).catch(() => disconnect('error'))
  }
  async function disconnect(state = 'off') {
    port?.disconnect()
    port = undefined
    bound = null
    const shared = epoch !== 0
    epoch = 0
    if (shared) await lockVault()
    await chrome.storage.session.set({ [statusKey]: { state } })
  }
  enqueue(async () => {
    const status = (await chrome.storage.session.get(statusKey))[statusKey] as
      | { state?: string }
      | undefined
    if (status?.state === 'ready' || (await session())?.desktop) await lockVault()
    await chrome.storage.session.remove(statusKey)
  })

  async function publish() {
    const entry = await session()
    if (!entry || !epoch || entry.expiresAt <= Date.now()) return
    if (
      (await scope()) !== bound ||
      entry.sub !== (await currentTokenSub()) ||
      entry.material.publicKey !== publicKey
    ) {
      await disconnect('error')
      return
    }
    port?.postMessage({
      type: 'unlock',
      epoch,
      material: entry.material,
      expiresAt: entry.expiresAt,
    })
  }

  async function connect(key: string, sub: string) {
    if (port) return
    bound = await scope()
    if (!key || !bound || (await currentTokenSub()) !== sub) throw new Error('Account changed')
    publicKey = key
    const native = chrome.runtime.connectNative(host)
    port = native
    native.onDisconnect.addListener(() => {
      void chrome.runtime.lastError
      enqueue(async () => {
        if (port === native) await disconnect('error')
      })
    })
    native.onMessage.addListener((msg) =>
      enqueue(async () => {
        if (native !== port) return
        if ((await scope()) !== bound) return disconnect('error')
        if (msg.type === 'pending' || msg.type === 'ready') {
          await chrome.storage.session.set({ [statusKey]: { state: msg.type, code: msg.code } })
          if (msg.type === 'ready') {
            epoch = msg.epoch
            await publish()
          }
        } else if (msg.type === 'lock' && epoch) {
          epoch = msg.epoch
          await lockVault()
        } else if (msg.type === 'unlock' && epoch && epoch === msg.epoch) {
          const sub = await currentTokenSub()
          const { material, expiresAt } = msg
          const remaining = expiresAt - Date.now()
          if (
            !sub ||
            material?.publicKey !== publicKey ||
            typeof material.vaultKey !== 'string' ||
            typeof material.privateKey !== 'string' ||
            !Number.isFinite(expiresAt) ||
            remaining <= 0 ||
            remaining > AUTO_LOCK_MINUTES * 60000
          )
            return disconnect('error')
          await chrome.storage.session.set({
            [VAULT_SESSION_KEY]: { material, expiresAt, sub, desktop: true },
          })
          await chrome.alarms.create('auto-lock', { when: expiresAt })
        }
      })
    )
    native.postMessage({ type: 'join', scope: JSON.stringify([bound, key]) })
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.url?.split('?')[0] !== chrome.runtime.getURL('popup.html')
    )
      return
    if (msg?.type === 'desktop:connect') enqueue(() => connect(msg.key, msg.sub))
    else if (msg?.type === 'desktop:disconnect') enqueue(() => disconnect())
    else return
    respond(true)
  })
  chrome.storage.local.onChanged.addListener((changes) => {
    const tokens = changes[TOKENS_KEY]
    if (
      changes[SETTINGS_KEY] ||
      (tokens &&
        jwtSub((tokens.oldValue as { accessToken?: string })?.accessToken) !==
          jwtSub((tokens.newValue as { accessToken?: string })?.accessToken))
    ) {
      enqueue(async () => {
        if (port) await disconnect()
      })
    }
  })
  chrome.storage.session.onChanged.addListener((changes) => {
    const change = changes[VAULT_SESSION_KEY]
    if (!change || !epoch) return
    const value = change.newValue as StoredVaultSession | undefined
    if (!value) port?.postMessage({ type: 'lock' })
    else if (!value.desktop) enqueue(publish)
  })
}
