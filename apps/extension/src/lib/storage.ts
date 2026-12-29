// What the extension keeps on disk (chrome.storage.local): where the API is
// and the session tokens. Nothing here can decrypt the vault.

interface Settings {
  /** Origin of the Go API (apps/api). */
  apiUrl: string
  /** Origin of the web app, for the links the popup cannot handle itself. */
  appUrl: string
}

interface Tokens {
  accessToken: string
  refreshToken: string
}

export const DEFAULT_SETTINGS: Settings = {
  apiUrl: import.meta.env.VITE_DEFAULT_API_URL,
  appUrl: import.meta.env.VITE_DEFAULT_APP_URL,
}

export const SETTINGS_KEY = 'settings'
export const TOKENS_KEY = 'tokens'
/** Set by the background script: the version waiting to be installed. */
export const UPDATE_KEY = 'update'

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY)
  return { ...DEFAULT_SETTINGS, ...(stored[SETTINGS_KEY] as Partial<Settings> | undefined) }
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings })
}

export async function getTokens(): Promise<Tokens | null> {
  const stored = await chrome.storage.local.get(TOKENS_KEY)
  const local = stored[TOKENS_KEY] as Tokens | undefined
  if (local) return local
  if (!import.meta.env.CHROME) return null
  // A companion profile borrows only the short-lived access token. Its
  // lifetime cannot outlive the unlocked vault or the configured origin.
  const vault = (await chrome.storage.session.get('vault')).vault as
    | { expiresAt: number; guestAccess?: string; server?: string }
    | undefined
  if (!vault?.guestAccess || !(vault.expiresAt > Date.now())) return null
  const { apiUrl, appUrl } = await getSettings()
  if (vault.server !== JSON.stringify([apiUrl, appUrl])) return null
  return { accessToken: vault.guestAccess, refreshToken: '' }
}

export async function saveTokens(tokens: Tokens): Promise<void> {
  await chrome.storage.local.set({ [TOKENS_KEY]: tokens })
}

export async function clearTokens(): Promise<void> {
  await chrome.storage.local.remove(TOKENS_KEY)
}
