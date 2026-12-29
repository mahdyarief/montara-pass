import type { Models } from '@montara-pass/shared/api/models'

import { hasAccountPassword } from '@montara-pass/shared/auth/reauth'
import { COMMUNITY } from '@montara-pass/shared/constants/edition'
import { AUTO_LOCK_MINUTES } from '@montara-pass/shared/constants/vault'
import { formatDate } from '@montara-pass/shared/date'
import { checked, submitForm } from '@montara-pass/shared/react/form'
import { useSelector } from '@tanstack/react-form'
import { useEffect, useRef, useState } from 'react'

import { getBilling, getProfile, signOut } from '../../lib/api'
import { originOf, safeAppUrl } from '../../lib/origin'
import { ServerFormSchema } from '../../lib/schemas'
import { lockVault } from '../../lib/session'
import { DEFAULT_SETTINGS, getSettings, saveSettings } from '../../lib/storage'
import { useAppForm } from '../form'
import { ArrowLeftIcon, ExternalLinkIcon, LockIcon } from '../icons'
import Desktop from './desktop'
import TwoFactor from './two-factor'

interface SettingsProps {
  /** `saved` when a server was saved, which can end the session. */
  onClose: (saved?: boolean) => void
  /** Given while the vault is unlocked. */
  onLock?: () => void
  /** Given while someone is signed in. */
  onSignOut?: () => void
}

/**
 * `bun run watch`: dev mode can be switched on, for an API and a web app that
 * run apart, each with its own URL. A released build never offers it.
 */
const DEV = import.meta.env.MODE === 'development'

/**
 * Dev mode is on when the saved server has a web app of its own. The build's
 * own two URLs are what it falls back to with dev mode off, so they count as off.
 */
const isDevMode = ({ apiUrl, appUrl }: { apiUrl: string; appUrl: string }) =>
  DEV &&
  appUrl !== apiUrl &&
  (apiUrl !== DEFAULT_SETTINGS.apiUrl || appUrl !== DEFAULT_SETTINGS.appUrl)

const SITE_URL = 'https://montarapass.com'
const DOCS_URL = 'https://docs.montarapass.com'

/**
 * The two origins a valid server form stands for. The API and the web app
 * have their own origins, so a self-hosted server gives both.
 */
function originsOf(value: {
  selfHosted: boolean
  devMode: boolean
  apiUrl: string
  appUrl: string
}) {
  const dev = DEV && value.devMode
  const apiOrigin = dev || value.selfHosted ? originOf(value.apiUrl)! : DEFAULT_SETTINGS.apiUrl
  if (dev || value.selfHosted) return { apiOrigin, appOrigin: originOf(value.appUrl)! }
  return { apiOrigin, appOrigin: DEFAULT_SETTINGS.appUrl }
}

/** One line on the user's plan: the subscription, else what they own. */
function planSummary({ subscription, purchases }: Models.BillingOverview) {
  if (subscription?.status === 'active') {
    const when = subscription.canceled_at ? 'ends' : 'renews'
    return `${subscription.plan.name}, ${when} ${formatDate(subscription.current_period_end)}`
  }
  if (subscription?.status === 'pending') return `${subscription.plan.name}, waiting for payment`
  const owned = purchases.filter((purchase) => purchase.status === 'paid')
  return owned.length
    ? owned.map((purchase) => purchase.plan.name).join(', ')
    : 'No plan. See plans'
}

export default function Settings({ onClose, onLock, onSignOut }: SettingsProps) {
  const [saved, setSaved] = useState(DEFAULT_SETTINGS)
  const [email, setEmail] = useState('')
  // Whether signing in asks for an authenticator code; undefined while loading.
  const [totpEnabled, setTotpEnabled] = useState<boolean>()
  const [hasPassword, setHasPassword] = useState(true)
  // undefined while loading; null where the server has no billing.
  const [billing, setBilling] = useState<Models.BillingOverview | null>()
  // What the browser said about reaching the server, as opposed to the fields.
  const [error, setError] = useState('')

  /** The browser's answer to the last request for access to the server. */
  const asked = useRef<Promise<boolean>>(Promise.resolve(false))

  const signedIn = !!onSignOut

  const form = useAppForm({
    // What is saved, once it has been read: the form starts over from it.
    defaultValues: {
      selfHosted: saved.apiUrl !== DEFAULT_SETTINGS.apiUrl,
      devMode: isDevMode(saved),
      apiUrl: saved.apiUrl,
      appUrl: saved.appUrl,
    },
    validationLogic: checked,
    validators: { onDynamic: ServerFormSchema },
    onSubmit: async ({ value }) => {
      setError('')

      const { apiOrigin, appOrigin } = originsOf(value)
      if (!(await asked.current)) {
        setError(`Without access to ${apiOrigin} the extension cannot reach that server.`)
        return
      }

      // Another server: the session belongs to the one the extension leaves.
      // It is ended there and its tokens and vault keys forgotten before the
      // new address is saved, so they are never sent to the new server.
      if (apiOrigin !== saved.apiUrl) {
        await lockVault()
        await signOut()
      }
      await saveSettings({ apiUrl: apiOrigin, appUrl: appOrigin })
      onClose(true)
    },
  })

  /**
   * Ask the browser for the server's site before the form goes through its
   * checks: a permission prompt is only shown in direct response to a user
   * action, and the form answers a moment later. It says yes without a prompt
   * unless site access was taken away in the browser.
   */
  const ask = () => {
    const value = form.state.values
    asked.current = ServerFormSchema.safeParse(value).success
      ? chrome.permissions.request({
          origins: [`${originsOf(value).apiOrigin}/*`],
        })
      : Promise.resolve(false)
  }

  useEffect(() => {
    void getSettings().then(setSaved)
  }, [])

  // The row shows without the address when the server cannot be reached.
  useEffect(() => {
    if (!signedIn) return
    void getProfile()
      .then((profile) => {
        setEmail(profile.user.email)
        setTotpEnabled(profile.totp_enabled ?? false)
        setHasPassword(hasAccountPassword(profile))
      })
      .catch(() => {})
    if (!COMMUNITY) {
      void getBilling()
        .then(setBilling)
        .catch(() => setBilling(null))
    }
  }, [signedIn])

  const values = useSelector(form.store, (state) => state.values)
  const { selfHosted } = values
  const dev = DEV && values.devMode
  // Whether saving would point the extension somewhere else. A field that is
  // not a URL yet counts as a change, so Save shows what is wrong with it.
  const target = originsOf(values)
  const changed = target.apiOrigin !== saved.apiUrl || target.appOrigin !== saved.appUrl

  // One line under the fields says what is wrong with them, or with the server.
  const fieldError = useSelector(form.store, (state) =>
    Object.values(state.fieldMeta)
      .filter((meta) => meta?.isTouched)
      .flatMap((meta) => meta!.errors as { message?: string }[])
      .find((issue) => issue?.message)
  )?.message
  const shownError = fieldError || error
  const trustedAppUrl = safeAppUrl(saved.appUrl)

  return (
    <div className="settings">
      <header className="set-head">
        <button type="button" className="icon-button" aria-label="Back" onClick={() => onClose()}>
          <ArrowLeftIcon />
        </button>
        <h1>Settings</h1>
        <span className="muted set-version">Version {chrome.runtime.getManifest().version}</span>
      </header>

      {signedIn && (
        <section className="set-section" aria-labelledby="set-account">
          <h2 id="set-account">Account</h2>
          <div className="set-card">
            <div className="set-row">
              <span className="set-text">
                Email
                <span className="muted">{email || '…'}</span>
              </span>
              <span className="set-actions">
                {onLock && (
                  <button type="button" className="secondary" onClick={onLock}>
                    <LockIcon />
                    <span>Lock</span>
                  </button>
                )}
                <button type="button" className="secondary" onClick={onSignOut}>
                  <span>Sign out</span>
                </button>
              </span>
            </div>

            {trustedAppUrl && (
              <a
                className="set-row"
                href={`${trustedAppUrl}/profile`}
                target="_blank"
                rel="noreferrer"
              >
                <span className="set-text">
                  Manage account
                  <span className="muted">Your profile, in the web app</span>
                </span>
                <ExternalLinkIcon />
              </a>
            )}

            {/* With folders, in the web app: an import may make folders, and a
                file picker opened from the popup closes it. */}
            {trustedAppUrl && (
              <a
                className="set-row"
                href={`${trustedAppUrl}/settings#settings-transfer`}
                target="_blank"
                rel="noreferrer"
              >
                <span className="set-text">
                  Import & export
                  <span className="muted">Move the vault to or from a file, in the web app</span>
                </span>
                <ExternalLinkIcon />
              </a>
            )}

            {trustedAppUrl && billing !== null && !COMMUNITY && (
              <a
                className="set-row"
                href={`${trustedAppUrl}/billing`}
                target="_blank"
                rel="noreferrer"
              >
                <span className="set-text">
                  Plan
                  <span className="muted">{billing ? planSummary(billing) : '…'}</span>
                </span>
                <ExternalLinkIcon />
              </a>
            )}
          </div>
        </section>
      )}

      <section className="set-section" aria-labelledby="set-security">
        <h2 id="set-security">Security</h2>
        <div className="set-card">
          {import.meta.env.CHROME && signedIn && <Desktop />}
          {signedIn && (
            <TwoFactor enabled={totpEnabled} hasPassword={hasPassword} onChange={setTotpEnabled} />
          )}
          <div className="set-row">
            <span className="set-text">
              Auto-lock
              <span className="muted">The vault locks when it has not been used for this long</span>
            </span>
            <span className="set-value">{AUTO_LOCK_MINUTES} minutes</span>
          </div>
        </div>
      </section>

      <section className="set-section" aria-labelledby="set-server">
        <h2 id="set-server">Server</h2>
        <form
          className="set-card"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            ask()
            void submitForm(e.currentTarget, form)
          }}
        >
          <label className="set-row toggle" htmlFor="set-self-hosted">
            <span className="set-text">
              Self-hosted
              <span className="muted">Use your own Montara Pass server</span>
            </span>
            <form.AppField
              name="selfHosted"
              children={(field) => <field.Switch id="set-self-hosted" />}
            />
          </label>

          {DEV && (
            <label className="set-row toggle" htmlFor="set-dev-mode">
              <span className="set-text">
                Dev mode
                <span className="muted">An API server and a web app at their own URLs</span>
              </span>
              <form.AppField
                name="devMode"
                children={(field) => <field.Switch id="set-dev-mode" />}
              />
            </label>
          )}

          {dev ? (
            <>
              <label className="set-row set-field" htmlFor="set-api-dev">
                <span className="set-text">API server</span>
                <form.AppField
                  name="apiUrl"
                  children={(field) => <field.Input id="set-api-dev" />}
                />
              </label>

              <label className="set-row set-field" htmlFor="set-app">
                <span className="set-text">Web app</span>
                <form.AppField name="appUrl" children={(field) => <field.Input id="set-app" />} />
              </label>
            </>
          ) : (
            <>
              <label className="set-row set-field" htmlFor="set-api">
                <span className="set-text">
                  Server URL
                  <span className="muted">
                    {selfHosted ? 'The address of your server' : 'The Montara Pass server'}
                  </span>
                </span>
                {/* Only the origin is kept; the API's routes are under /v1. */}
                {selfHosted ? (
                  <form.AppField
                    name="apiUrl"
                    children={(field) => (
                      <field.Input
                        id="set-api"
                        placeholder={DEV ? 'http://localhost:8080' : 'https://api.example.com'}
                      />
                    )}
                  />
                ) : (
                  // The server every release knows: shown, not asked for.
                  <input id="set-api" value={DEFAULT_SETTINGS.apiUrl} disabled readOnly />
                )}
              </label>

              {selfHosted && (
                <label className="set-row set-field" htmlFor="set-app-url">
                  <span className="set-text">
                    Web app URL
                    <span className="muted">Where profile and the web app links open</span>
                  </span>
                  <form.AppField
                    name="appUrl"
                    children={(field) => (
                      <field.Input
                        id="set-app-url"
                        placeholder={DEV ? 'http://localhost:3000' : 'https://app.example.com'}
                      />
                    )}
                  />
                </label>
              )}
            </>
          )}

          <div className="set-row">
            <span className="set-text">
              {shownError ? (
                <span className="error" role="alert">
                  {shownError}
                </span>
              ) : (
                <span className="muted">
                  {signedIn ? 'Changing the server signs you in again.' : 'Saved in this browser.'}
                </span>
              )}
            </span>
            <form.AppForm>
              <form.SubmitButton label="Save" busyLabel="Saving…" disabled={!changed} />
            </form.AppForm>
          </div>
        </form>
      </section>

      <section className="set-section" aria-labelledby="set-other">
        <h2 id="set-other">Other</h2>
        <div className="set-card">
          {trustedAppUrl && (
            <a className="set-row" href={trustedAppUrl} target="_blank" rel="noreferrer">
              <span className="set-text">
                Open the web app
                <span className="muted">Folders, sharing and the trash</span>
              </span>
              <ExternalLinkIcon />
            </a>
          )}

          <a className="set-row" href={DOCS_URL} target="_blank" rel="noreferrer">
            <span className="set-text">Documentation</span>
            <ExternalLinkIcon />
          </a>
        </div>
      </section>

      <footer className="set-foot">
        <a href={`${SITE_URL}/terms`} target="_blank" rel="noreferrer">
          Terms of Service
        </a>
        <a href={`${SITE_URL}/privacy`} target="_blank" rel="noreferrer">
          Privacy Policy
        </a>
      </footer>
    </div>
  )
}
