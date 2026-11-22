// Trusted popup window coordination for WebAuthn passkey consent ceremonies.
// Zero dependencies so background.ts can import it directly.

export const PASSKEY_PREFIX = 'passkey:'
const PASSKEY_TTL_MINUTES = 5
const VAULT_SESSION_KEY = 'vault'

export const passkeyKey = (ceremonyId: string) => `${PASSKEY_PREFIX}${ceremonyId}`

export interface PendingPasskeyCeremony {
  ceremonyId: string
  tabId: number
  url: string
  request: { id: string; kind: string; conditional?: boolean; [key: string]: unknown }
  windowId?: number
  at: number
}

export async function listPasskeyCeremonies(): Promise<PendingPasskeyCeremony[]> {
  const all = await chrome.storage.session.get(null)
  return Object.entries(all)
    .filter(([key]) => key.startsWith(PASSKEY_PREFIX))
    .map(([, value]) => value as PendingPasskeyCeremony)
}

export async function finishPasskeyCeremony(
  entry: PendingPasskeyCeremony,
  answer: object,
  closeWindow = true
): Promise<void> {
  const key = passkeyKey(entry.ceremonyId)
  await chrome.storage.session.remove(key)
  await chrome.alarms.clear(key)
  await chrome.tabs
    .sendMessage(
      entry.tabId,
      { type: 'passkey:answer', id: entry.request.id, answer },
      { frameId: 0 }
    )
    .catch(() => undefined)
  if (closeWindow && entry.windowId !== undefined) {
    await chrome.windows.remove(entry.windowId).catch(() => undefined)
  }
}

export async function expirePasskeyCeremony(alarmName: string): Promise<void> {
  const stored = await chrome.storage.session.get(alarmName)
  const entry = stored[alarmName] as PendingPasskeyCeremony | undefined
  if (entry) await finishPasskeyCeremony(entry, {})
}

export async function cleanupTabPasskeyCeremonies(tabId: number): Promise<void> {
  const entries = await listPasskeyCeremonies()
  for (const entry of entries) {
    if (entry.tabId !== tabId) continue
    const key = passkeyKey(entry.ceremonyId)
    await chrome.storage.session.remove(key)
    await chrome.alarms.clear(key)
    if (entry.windowId !== undefined) {
      await chrome.windows.remove(entry.windowId).catch(() => undefined)
    }
  }
}

export async function cleanupWindowPasskeyCeremonies(windowId: number): Promise<void> {
  const entries = await listPasskeyCeremonies()
  for (const entry of entries) {
    if (entry.windowId !== windowId) continue
    const answer = entry.request.conditional ? {} : { error: 'NotAllowedError' }
    await finishPasskeyCeremony(entry, answer, false)
  }
}

export async function resolvePasskeyCeremony(
  ceremonyId: string,
  rawAnswer: unknown
): Promise<void> {
  const key = passkeyKey(ceremonyId)
  const stored = await chrome.storage.session.get(key)
  const entry = stored[key] as PendingPasskeyCeremony | undefined
  if (!entry) return
  const answer = typeof rawAnswer === 'object' && rawAnswer !== null ? rawAnswer : {}
  await finishPasskeyCeremony(entry, answer)
}

export async function beginPasskeyCeremony(
  tabId: number,
  senderUrl: string,
  req: PendingPasskeyCeremony['request'] | undefined,
  canProceed: () => Promise<boolean>
): Promise<boolean> {
  if (!req || typeof req.id !== 'string' || (req.kind !== 'create' && req.kind !== 'get')) {
    return false
  }
  if (!(await canProceed())) return false

  // Conditional autofill requests stay quiet when the vault is locked so a
  // background page cannot pop up an unlock window unprompted.
  if (req.conditional === true) {
    const session = await chrome.storage.session.get(VAULT_SESSION_KEY)
    const vault = session[VAULT_SESSION_KEY] as { expiresAt?: number } | undefined
    if (!vault || typeof vault.expiresAt !== 'number' || Date.now() >= vault.expiresAt) {
      return false
    }
  }

  // Close any earlier ceremony on this tab before starting a new one.
  const existing = await listPasskeyCeremonies()
  for (const entry of existing) {
    if (entry.tabId === tabId) {
      await finishPasskeyCeremony(entry, {})
    }
  }

  const ceremonyId = crypto.randomUUID()
  const entryKey = passkeyKey(ceremonyId)
  const entry: PendingPasskeyCeremony = {
    ceremonyId,
    tabId,
    url: senderUrl,
    request: req,
    at: Date.now(),
  }
  await chrome.storage.session.set({ [entryKey]: entry })
  await chrome.alarms.create(entryKey, { delayInMinutes: PASSKEY_TTL_MINUTES })

  try {
    const win = await chrome.windows.create({
      url: chrome.runtime.getURL(`passkey.html?id=${encodeURIComponent(ceremonyId)}`),
      type: 'popup',
      width: 400,
      height: 460,
      focused: true,
    })
    await chrome.storage.session.set({
      [entryKey]: { ...entry, windowId: win?.id },
    })
    return true
  } catch {
    await chrome.storage.session.remove(entryKey)
    await chrome.alarms.clear(entryKey)
    return false
  }
}

export async function cancelPasskeyCeremony(tabId: number, requestId: string): Promise<void> {
  if (!requestId) return
  const entries = await listPasskeyCeremonies()
  for (const entry of entries) {
    if (entry.tabId !== tabId || entry.request.id !== requestId) continue
    const entryKey = passkeyKey(entry.ceremonyId)
    await chrome.storage.session.remove(entryKey)
    await chrome.alarms.clear(entryKey)
    if (entry.windowId !== undefined) {
      await chrome.windows.remove(entry.windowId).catch(() => undefined)
    }
  }
}
