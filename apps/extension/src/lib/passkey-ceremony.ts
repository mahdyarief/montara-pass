// Passkey consent frame coordination for WebAuthn ceremonies. The consent
// lives in passkey.html, framed in the top corner of the page that asked —
// the same way the save and offer prompts are framed by content.ts.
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
  at: number
}

export async function listPasskeyCeremonies(): Promise<PendingPasskeyCeremony[]> {
  const all = await chrome.storage.session.get(null)
  return Object.entries(all)
    .filter(([key]) => key.startsWith(PASSKEY_PREFIX))
    .map(([, value]) => value as PendingPasskeyCeremony)
}

/** Tell the tab's content script. Frame 0 is the top page it runs on. */
const toTab = (tabId: number, message: object): Promise<unknown> =>
  chrome.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => undefined)

export async function finishPasskeyCeremony(
  entry: PendingPasskeyCeremony,
  answer: object
): Promise<void> {
  const key = passkeyKey(entry.ceremonyId)
  await chrome.storage.session.remove(key)
  await chrome.alarms.clear(key)
  // The answer also unmounts the consent frame in content.ts.
  await toTab(entry.tabId, { type: 'passkey:answer', id: entry.request.id, answer })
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
  }
}

/** Cancel every pending passkey ceremony (e.g. on sign-out or account switch). */
export async function cancelAllPasskeyCeremonies(): Promise<void> {
  for (const entry of await listPasskeyCeremonies()) await finishPasskeyCeremony(entry, {})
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
  // background page cannot pop up an unlock prompt unprompted.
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
    // Ask the tab's content script to frame passkey.html in the corner, as it
    // does the save prompt. It is answered through passkey:resolve.
    await chrome.tabs.sendMessage(tabId, { type: 'passkey:mount', ceremonyId }, { frameId: 0 })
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
    // An empty answer takes the frame down; the page already walked away.
    await finishPasskeyCeremony(entry, {})
  }
}
