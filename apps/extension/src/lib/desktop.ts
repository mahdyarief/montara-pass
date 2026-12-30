import { AUTO_LOCK_MINUTES } from '@montara-pass/shared/constants/vault'

import {
  clearAllPending,
  jwtSub,
  lockVault,
  VAULT_SESSION_KEY,
  type StoredVaultSession,
} from './session'
import { getSettings, SETTINGS_KEY, TOKENS_KEY } from './storage'
import { renewAccess } from './transport'

const statusKey = 'desktopStatus'
const pairKey = 'desktopPair'
const host = 'com.montara.pass'
const retry = 'desktop-reconnect'

interface Pair {
  ticket: string
  server: string
  sub: string | null
  key?: string
}

async function session(): Promise<StoredVaultSession | undefined> {
  return (await chrome.storage.session.get(VAULT_SESSION_KEY))[VAULT_SESSION_KEY] as
    | StoredVaultSession
    | undefined
}
async function current() {
  const { apiUrl, appUrl } = await getSettings()
  const tokens = (await chrome.storage.local.get(TOKENS_KEY))[TOKENS_KEY] as
    | { accessToken: string }
    | undefined
  return {
    server: JSON.stringify([apiUrl, appUrl]),
    sub: jwtSub(tokens?.accessToken),
    access: tokens?.accessToken,
  }
}
async function storedPair() {
  return (await chrome.storage.local.get(pairKey))[pairKey] as Pair | undefined
}

// The service worker owns the native port. Only a pairing capability and
// public identity persist. Companion credentials live inside the vault session.
export function startDesktop() {
  let port: chrome.runtime.Port | undefined
  let epoch = 0
  let pair: Pair | undefined
  let queue = Promise.resolve()
  function enqueue(action: () => Promise<void>) {
    queue = queue
      .then(action)
      .catch(() => disconnect('error'))
      .catch(() => undefined)
  }
  async function disconnect(state = 'off', forget = false) {
    const native = port
    port = undefined
    const shared = epoch !== 0
    epoch = 0
    if (forget) {
      try {
        native?.postMessage({ type: 'forget' })
      } catch {
        /* host exited */
      }
    }
    native?.disconnect()
    if (shared) {
      await lockVault()
      if (!pair?.sub) await clearAllPending()
    }
    pair = undefined
    if (forget) {
      await chrome.storage.local.remove(pairKey)
      await chrome.alarms.clear(retry)
    } else if (await storedPair()) await chrome.alarms.create(retry, { delayInMinutes: 1 })
    await chrome.storage.session.set({ [statusKey]: { state } })
  }

  async function publish() {
    const entry = await session()
    if (!entry || !epoch || !pair || entry.expiresAt <= Date.now()) return
    const identity = await current()
    if (pair.server !== identity.server || pair.sub !== identity.sub)
      return disconnect('error', true)
    if (!pair.sub) {
      port?.postMessage({ type: 'touch', epoch })
      return
    }
    if (entry.sub !== pair.sub || entry.material.publicKey !== pair.key)
      return disconnect('error', true)
    port?.postMessage({
      type: 'unlock',
      epoch,
      material: entry.material,
      expiresAt: entry.expiresAt,
      access: identity.access,
    })
  }

  async function connect(config: Pair) {
    if (port) return
    pair = config
    const { server, sub } = await current()
    if (server !== config.server || sub !== config.sub || (!config.key && sub))
      return disconnect('error', true)
    const native = chrome.runtime.connectNative(host)
    port = native
    let subject: string | undefined
    let publicKey: string | undefined
    native.onDisconnect.addListener(() => {
      void chrome.runtime.lastError
      enqueue(async () => {
        if (port === native) await disconnect('error')
      })
    })
    native.onMessage.addListener((msg) =>
      enqueue(async () => {
        if (native !== port) return
        const now = await current()
        if (now.server !== server || now.sub !== sub) return disconnect('error', true)
        if (msg.type === 'pending') {
          // A previously trusted profile that the desktop forgot must pair again.
          if (await storedPair()) return disconnect('error', true)
          await chrome.storage.session.set({ [statusKey]: { state: 'pending', code: msg.code } })
        } else if (msg.type === 'ready') {
          const [origin, user, key] = JSON.parse(msg.scope)
          if (origin !== server || !user || !key || (sub && (sub !== user || key !== config.key)))
            return disconnect('error', true)
          subject = user
          publicKey = key
          epoch = msg.epoch
          await chrome.storage.local.set({ [pairKey]: config })
          await chrome.alarms.clear(retry)
          await chrome.storage.session.set({ [statusKey]: { state: 'ready', code: msg.code } })
          if (sub) await publish()
        } else if (msg.type === 'lock' && epoch) {
          epoch = msg.epoch
          await lockVault()
          if (!sub) await clearAllPending()
        } else if (msg.type === 'prompt' && epoch && sub) {
          const url = chrome.runtime.getURL(
            'popup.html?view=full' + (msg.biometric ? '&touch=1' : '')
          )
          await chrome.tabs.create({ url })
        } else if (msg.type === 'refresh' && sub && epoch && epoch === msg.epoch) {
          if (await session()) {
            // A transient network failure leaves the existing vault deadline intact.
            void renewAccess(now.access).catch(() => undefined)
          }
        } else if (msg.type === 'unlock' && epoch && epoch === msg.epoch) {
          const { material, expiresAt, access } = msg
          const remaining = expiresAt - Date.now()
          if (
            !subject ||
            material?.publicKey !== publicKey ||
            typeof material.vaultKey !== 'string' ||
            typeof material.privateKey !== 'string' ||
            !Number.isFinite(expiresAt) ||
            remaining <= 0 ||
            remaining > AUTO_LOCK_MINUTES * 60000 ||
            (!sub && jwtSub(access) !== subject)
          )
            return disconnect('error')
          await chrome.storage.session.set({
            [VAULT_SESSION_KEY]: {
              material,
              expiresAt,
              sub: subject,
              desktop: true,
              desktopEpoch: epoch,
              ...(!sub ? { guestAccess: access, server } : {}),
            },
          })
          await chrome.alarms.create('auto-lock', { when: expiresAt })
        }
      })
    )
    native.postMessage({
      type: 'join',
      ticket: config.ticket,
      scope: sub ? JSON.stringify([server, sub, config.key]) : server,
      guest: !sub,
    })
  }
  async function resume() {
    const saved = await storedPair()
    if (saved && !port) await connect(saved)
  }
  enqueue(async () => {
    const status = (await chrome.storage.session.get(statusKey))[statusKey] as
      | { state?: string }
      | undefined
    if (status?.state === 'ready' || (await session())?.desktop) await lockVault()
    await chrome.storage.session.remove(statusKey)
    await resume()
  })
  chrome.runtime.onStartup.addListener(() => enqueue(resume))
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === retry) enqueue(resume)
  })
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.url?.split('?')[0] !== chrome.runtime.getURL('popup.html')
    )
      return
    if (msg?.type === 'desktop:connect')
      enqueue(async () => {
        const { server, sub } = await current()
        if (sub !== msg.sub) return disconnect('error')
        const ticket = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
          b.toString(16).padStart(2, '0')
        ).join('')
        await connect((await storedPair()) ?? { server, sub, ticket, key: msg.key })
      })
    else if (msg?.type === 'desktop:disconnect') enqueue(() => disconnect('off', true))
    else return
    respond(true)
  })
  chrome.storage.local.onChanged.addListener((changes) => {
    const tokens = changes[TOKENS_KEY]
    if (!tokens && !changes[SETTINGS_KEY]) return
    enqueue(async () => {
      const saved = pair ?? (await storedPair())
      if (!saved) return
      const { server, sub } = await current()
      if (saved.sub !== sub || saved.server !== server) return disconnect('off', true)
      if (tokens && sub) await publish()
    })
  })
  chrome.storage.session.onChanged.addListener((changes) => {
    if (!epoch) return
    if (changes.desktopRefresh && !pair?.sub) port?.postMessage({ type: 'refresh' })
    const change = changes[VAULT_SESSION_KEY]
    if (!change) return
    const value = change.newValue as StoredVaultSession | undefined
    if (!value) {
      const previous = change.oldValue as StoredVaultSession | undefined
      if (!previous?.desktopEpoch || previous.desktopEpoch === epoch)
        port?.postMessage({ type: 'lock', epoch })
    } else if (!value.desktop) enqueue(publish)
  })
}
