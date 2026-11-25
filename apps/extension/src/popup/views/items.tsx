import type { VaultItem } from '@montara-pass/shared/types/vault'

import { brandOf } from '@montara-pass/shared/brands'
import { encryptNewItem, type VaultKeys } from '@montara-pass/shared/crypto/vault'
import { itemSubtitle, scannedTotpFields } from '@montara-pass/shared/item'
import { initials } from '@montara-pass/shared/string'
import { currentTotpCode } from '@montara-pass/shared/totp'
import { linkOf } from '@montara-pass/shared/url'
import { maskUsername } from '@montara-pass/shared/username'
import { useEffect, useMemo, useRef, useState } from 'react'

import { createItem, markItemUsed, setItemPlacement, trashItem } from '../../lib/api'
import { fillLogin } from '../../lib/autofill'
import { fetchIcon } from '../../lib/icon'
import { hostOf, originOf } from '../../lib/origin'
import { touchVault } from '../../lib/session'
import { fillsSite, matchesSite } from '../../lib/site'
import { lastUsedLabel } from '../../lib/usage'
import {
  ArrowLeftIcon,
  ExpandIcon,
  ExternalLinkIcon,
  KeyIcon,
  LockIcon,
  LogOutIcon,
  MoreIcon,
  PlusIcon,
  QrIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  SortIcon,
} from '../icons'
import { ItemTile } from '../item-tile'
import { openFullScreen } from '../layout'
import { TotpCode, totpFromActiveTab } from '../totp'
import { UpdateButton } from '../update-button'
import { useDismiss } from '../use-dismiss'
import {
  searchAndSort,
  SORT_LABEL,
  useFolders,
  useVaultActions,
  useVaultItems,
  type Sort,
} from '../use-vault-items'
import AddItem from './add-item'
import ItemForm from './item-form'
import { ItemsRowMenu, type RowMenu } from './items-row-menu'
import ShareItem from './share-item'

interface ItemsProps {
  keys: VaultKeys
  onLock: () => void
  onSignOut: () => void
  /** The session ended underneath the popup. */
  onSignedOut: () => void
  onSettings: () => void
}

export default function Items({ keys, onLock, onSignOut, onSignedOut, onSettings }: ItemsProps) {
  const { items, user, error, load } = useVaultItems(keys, onSignedOut)
  const {
    notice,
    setNotice,
    refreshing,
    refresh,
    act: actOnVault,
    copy,
  } = useVaultActions(load, onSignedOut)
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null)
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [sort, setSort] = useState<Sort>('name')
  const [scanning, setScanning] = useState(false)
  const scanningRef = useRef(false)
  // Codes apart from the rest, as in an authenticator app.
  const [view, setView] = useState<'vault' | 'authenticator'>('vault')
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const folders = useFolders(keys)
  // Editing or sharing an item takes the place of the list.
  const [sub, setSub] = useState<{ mode: 'edit' | 'share'; id: string } | null>(null)
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null)
  const rowMenuRef = useRef<HTMLDivElement>(null)
  /** The More button the menu was opened from: focus goes back to it. */
  const openerRef = useRef<HTMLButtonElement | null>(null)

  // A row's menu closes on Escape and on a click anywhere else. Its own
  // button closes it by itself, on the click that follows.
  useDismiss(rowMenu !== null, [rowMenuRef, openerRef], (by) => {
    setRowMenu(null)
    if (by === 'escape') openerRef.current?.focus()
  })

  // Opening the menu, or turning its page, puts focus on the first choice.
  const menuId = rowMenu?.id
  const menuPage = rowMenu?.page
  useEffect(() => {
    rowMenuRef.current?.querySelector('button')?.focus()
  }, [menuId, menuPage])

  useEffect(() => {
    // activeTab lets the popup see the URL and title of the tab it was opened on.
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([active]) => {
      setTab(active ?? null)
    })
  }, [])

  // The account menu closes on Escape and on a click anywhere else.
  useDismiss(menuOpen, [menuRef], () => setMenuOpen(false))

  const pageHost = hostOf(tab?.url)

  const visible = useMemo(
    () =>
      searchAndSort(
        (items ?? []).filter(
          (item) =>
            item.secret !== null && (item.type === 'authenticator') === (view === 'authenticator')
        ),
        search,
        sort
      ),
    [items, search, sort, view]
  )

  // Logins saved for the page in the active tab: the only ones Fill is offered
  // for, so a look-alike domain is never one click away from a real password.
  const forThisSite = useMemo(
    () => (items ?? []).filter((item) => item.type === 'login' && fillsSite(item.secret, tab?.url)),
    [items, tab]
  )

  const handleFullScreen = async () => {
    await openFullScreen()
    window.close()
  }

  const fill = async (item: VaultItem) => {
    if (!tab?.id || !item.secret) return

    try {
      // Re-fetch the live tab right before injection so a cross-origin
      // navigation after the popup opened cannot receive this login.
      const current = await chrome.tabs.get(tab.id)
      const expectedOrigin = originOf(current.url)
      if (!expectedOrigin || !matchesSite(item.secret.url, current.url)) {
        setNotice('This tab is no longer on the matching site')
        return
      }

      void touchVault()
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: fillLogin,
        args: [item.secret.username ?? '', item.secret.password ?? '', expectedOrigin],
      })

      const filled = injection?.result
      if (filled?.username || filled?.password) {
        // The login is filled either way; an older server has no such route.
        await markItemUsed(item.id).catch(() => undefined)
        window.close()
      } else {
        setNotice('No login form found on this page')
      }
    } catch {
      setNotice('This page cannot be filled')
    }
  }

  const openRowMenu = (item: VaultItem, button: HTMLButtonElement) => {
    if (rowMenu?.id === item.id) {
      setRowMenu(null)
      return
    }

    // Hung under the button, or over it when there is more room above.
    const rect = button.getBoundingClientRect()
    const below = window.innerHeight - rect.bottom
    const right = window.innerWidth - rect.right
    openerRef.current = button
    setRowMenu({
      id: item.id,
      page: 'actions',
      style:
        below >= rect.top
          ? { top: rect.bottom + 4, right, maxHeight: below - 12, transformOrigin: 'top right' }
          : {
              bottom: window.innerHeight - rect.top + 4,
              right,
              maxHeight: rect.top - 12,
              transformOrigin: 'bottom right',
            },
    })
  }

  /** Runs a menu choice that changes the vault, then says how it went. */
  const act = (change: () => Promise<void>, done: string) => {
    setRowMenu(null)
    return actOnVault(change, done)
  }

  // The QR code a site shows when two-step sign-in is turned on, read off
  // the page and kept as an authenticator item.
  const scanPage = async () => {
    if (scanningRef.current) return
    scanningRef.current = true
    setScanning(true)
    try {
      await actOnVault(async () => {
        const [liveTab] = await chrome.tabs.query({ active: true, currentWindow: true })
        const totp = await totpFromActiveTab()
        if (!totp) throw new Error('No authenticator QR code was found on this page.')
        // The page the code was set up on is the provider's site, or fall back to a known brand.
        const liveHost = hostOf(liveTab?.url)
        const fields = scannedTotpFields(totp)
        const url = originOf(liveTab?.url) ?? fields.url ?? ''
        const name = totp.issuer || liveHost || 'Authenticator'
        const icon = brandOf(name)?.icon ? undefined : await fetchIcon(url, liveTab?.favIconUrl)
        const secret = {
          name,
          username: totp.account,
          totp: totp.uri,
          url,
          ...(icon !== undefined ? { icon } : {}),
        }
        await createItem({
          type: 'authenticator',
          ...(await encryptNewItem(keys, secret, 'authenticator')),
        })
      }, 'Authenticator added')
    } finally {
      scanningRef.current = false
      setScanning(false)
    }
  }

  const place = (item: VaultItem, folderId: string | null, done: string) =>
    act(() => setItemPlacement(item.id, { folder_id: folderId, favorite: item.favorite }), done)

  // Over the list rather than in it, so the rows do not jump when it comes and goes.
  const toast = notice && (
    <p className="toast" role="status">
      {notice}
    </p>
  )

  const subItem = sub && items?.find((item) => item.id === sub.id)
  if (sub && subItem) {
    const back = (said?: string) => {
      setSub(null)
      if (said) setNotice(said)
    }

    return (
      <div className="vault-sub">
        {toast}
        <button className="link back" onClick={() => back()}>
          <ArrowLeftIcon width={18} height={18} />
          All items
        </button>

        {sub.mode === 'share' ? (
          <ShareItem
            keys={keys}
            item={subItem}
            onDone={() => back()}
            onSignedOut={onSignedOut}
            onNotice={setNotice}
          />
        ) : (
          <ItemForm
            keys={keys}
            item={subItem}
            folders={folders}
            onCancel={() => back()}
            onSignedOut={onSignedOut}
            onSaved={() => {
              back('Item saved')
              void load()
            }}
          />
        )}
      </div>
    )
  }

  const menuItem = rowMenu && items?.find((item) => item.id === rowMenu.id)

  if (adding) {
    return (
      <AddItem
        keys={keys}
        tab={tab}
        onCancel={() => setAdding(false)}
        onSignedOut={onSignedOut}
        onSaved={() => {
          setAdding(false)
          setNotice('Login saved')
          void load()
        }}
      />
    )
  }

  return (
    <div className="vault">
      <header className="topbar">
        <h1>Vault</h1>
        <span className="spacer" />

        <UpdateButton />

        <button className="icon-button" aria-label="Lock vault" title="Lock vault" onClick={onLock}>
          <LockIcon />
        </button>

        <div className="menu-anchor" ref={menuRef}>
          <button
            className="avatar"
            aria-label="Account"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {user ? initials(user.name || user.email) : ''}
          </button>

          {menuOpen && (
            <div className="menu" role="menu">
              {user && (
                <div className="menu-user">
                  <span className="menu-name">{user.name}</span>
                  <span className="muted">{user.email}</span>
                </div>
              )}
              <button role="menuitem" className="menu-item" onClick={onSignOut}>
                <LogOutIcon />
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <label className="search">
        <SearchIcon />
        <input
          type="search"
          placeholder="Search all items"
          aria-label="Search all items"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoFocus
        />
      </label>

      {/* The menu hangs from a place on the screen, so the list must not move under it. */}
      <main className="panel" onScroll={() => rowMenu && setRowMenu(null)}>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {/* Pinned while the list scrolls; the logins for this site scroll away
            under it, and the sort bar then pins right beneath. */}
        <div className="tabs-band">
          <div role="tablist" aria-label="Item kind" className="view-tabs">
            {(
              [
                ['vault', 'Vault'],
                ['authenticator', 'Authenticator'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                role="tab"
                aria-selected={view === value}
                data-on={view === value || undefined}
                className="view-tab"
                onClick={() => setView(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {view === 'vault' && forThisSite.length > 0 && (
          <section aria-labelledby="for-this-site">
            <h2 id="for-this-site" className="section-title">
              For {pageHost} ({forThisSite.length})
            </h2>
            <div className="cards">
              {forThisSite.map((item) => (
                <button
                  key={item.id}
                  className="card"
                  aria-label={`Fill ${item.secret!.name}`}
                  onClick={() => void fill(item)}
                >
                  <span className="tile tile-accent">
                    <KeyIcon />
                  </span>
                  <span className="item-text">
                    <span className="item-name">Fill {item.secret!.name}</span>
                    <span className="muted">
                      {[
                        item.secret!.username ? maskUsername(item.secret!.username) : 'No username',
                        lastUsedLabel(item.last_used_at),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="list-bar">
          <button
            className="sort"
            onClick={() => setSort((current) => (current === 'name' ? 'updated' : 'name'))}
          >
            {SORT_LABEL[sort]}
            <SortIcon width={16} height={16} />
          </button>
          {visible.length > 0 && (
            <span className="muted list-count">
              {visible.length} {visible.length === 1 ? 'item' : 'items'}
            </span>
          )}
        </div>

        {items === null && !error && <p className="muted empty">Decrypting…</p>}

        {items !== null && visible.length === 0 && (
          <p className="muted empty">
            {items.length === 0
              ? 'Your vault is empty.'
              : search
                ? 'Nothing matches your search.'
                : view === 'authenticator'
                  ? 'No authenticators yet. Scan a QR code to add one.'
                  : 'No items yet.'}
          </p>
        )}

        <ul className="items">
          {visible.map((item) => {
            // An authenticator's row gives its room to the code; its website
            // is in the full-screen view.
            const hasSite = item.type === 'login' || item.type === 'passkey'
            const name = item.secret!.name
            const website = hasSite ? linkOf(item.secret!.url) : null

            return (
              <li key={item.id}>
                <ItemTile item={item} />

                <div className="item-text">
                  <span className="item-name">{name}</span>
                  {/* An authenticator names the account its code is for, masked, or nothing. */}
                  {(item.type !== 'authenticator' || item.secret!.username) && (
                    <span className="muted">{itemSubtitle(item)}</span>
                  )}
                </div>

                {item.type === 'authenticator' && (
                  // The code, live, at the right as in an authenticator app.
                  // Pressing it copies the code of that moment: the one shown
                  // may be a second behind.
                  <button
                    className="totp-copy"
                    aria-label={`Copy code for ${name}`}
                    title="Copy code"
                    onClick={() =>
                      void currentTotpCode(item.secret!.totp).then(
                        (code) => copy(code, 'code'),
                        () => copy(undefined, 'code')
                      )
                    }
                  >
                    <TotpCode uri={item.secret!.totp} />
                  </button>
                )}

                {/* Shown on hover and on keyboard focus; always there to a screen reader. */}
                <span className="row-actions">
                  {website && (
                    <a
                      className="icon-button"
                      href={website}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Launch website of ${name}`}
                      title="Launch website"
                    >
                      <ExternalLinkIcon />
                    </a>
                  )}
                  <button
                    className="icon-button"
                    aria-label={`More actions for ${name}`}
                    title="More"
                    aria-haspopup="menu"
                    aria-expanded={rowMenu?.id === item.id}
                    onClick={(e) => openRowMenu(item, e.currentTarget)}
                  >
                    <MoreIcon />
                  </button>
                </span>
              </li>
            )
          })}
        </ul>
      </main>

      {rowMenu && menuItem && (
        <ItemsRowMenu
          rowMenu={rowMenu}
          menuItem={menuItem}
          rowMenuRef={rowMenuRef}
          folders={folders}
          setRowMenu={setRowMenu}
          onCopy={(value, what) => void copy(value, what)}
          onPlace={(item, folderId, done) => void place(item, folderId, done)}
          onOpenSub={(mode, id) => setSub({ mode, id })}
          onTrash={(item) =>
            void act(() => trashItem(item.id), 'Moved to the trash. The web app can restore it.')
          }
        />
      )}

      {toast}

      <footer className="bottombar">
        <button className="icon-button" aria-label="Settings" title="Settings" onClick={onSettings}>
          <SettingsIcon />
        </button>
        <button
          className="icon-button"
          aria-label="Refresh vault"
          title="Refresh vault"
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshIcon className={refreshing ? 'spin' : undefined} />
        </button>
        <button
          className="icon-button"
          aria-label="Add login"
          title="Add login"
          onClick={() => setAdding(true)}
        >
          <PlusIcon />
        </button>
        <button
          className="icon-button"
          aria-label="Scan QR code on this page"
          title="Scan QR code on this page"
          disabled={scanning}
          onClick={() => void scanPage()}
        >
          <QrIcon />
        </button>

        <span className="spacer" />

        <button className="secondary full-screen" onClick={() => void handleFullScreen()}>
          <ExpandIcon width={18} height={18} />
          Full screen
        </button>
      </footer>
    </div>
  )
}
