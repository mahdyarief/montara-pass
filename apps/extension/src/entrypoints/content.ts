// The page side of the inline menu: a badge inside the focused login field and
// a frame under it that holds the menu (inline.html). The manifest runs it on
// every page, in the top frame only. It also notices a login being submitted
// and frames the prompt that offers to save it (inline.html#save). On a page
// that asks for a login it frames, in the same corner, the logins the vault
// has for the site (inline.html#offer).
//
// It never sees the vault: the frames are extension pages, which the page
// around them can neither read nor script, and the menu fills the form itself.
// A login the user typed into the page is passed on to the background script.
// A request for a passkey comes from src/entrypoints/passkey-page.content.ts
// and is coordinated by the background script, which asks for the consent
// frame (passkey.html) to be mounted here in the page's corner; the answer
// passes through here on its way back to the page that asked.
// It also notices a payment card, or a contact (a name with an address or a
// phone), being sent, and frames the same prompt for it. Like the background
// script it imports nothing but WXT's wrapper, apart from
// src/lib/card-capture.ts, src/lib/contact-capture.ts, and
// src/lib/visibility.ts, which import nothing themselves.
// Keep the message names in sync with src/inline/main.tsx,
// src/entrypoints/background.ts and src/entrypoints/passkey-page.content.ts.

import { defineContentScript } from 'wxt/utils/define-content-script'

import { cardFrom } from '../lib/card-capture'
import { contactFrom } from '../lib/contact-capture'
import {
  isRectStable,
  isRectUnclipped,
  isStyleUnredressed,
  samplePoints,
  type RectLike,
  watchTopLayer,
} from '../lib/visibility'

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',
  main() {
    // Reject CSP-sandboxed / opaque-origin documents (window.origin === 'null')
    // even when window.location.origin still reflects the host URL.
    if (window.origin === 'null') return

    const FRAME_URL = chrome.runtime.getURL('inline.html')
    const ORIGIN = window.origin
    const BADGE = 24
    const MAX_HEIGHT = 320
    const MIN_RECT_STABLE_MS = 150

    let field: HTMLInputElement | null = null
    let frame: HTMLIFrameElement | null = null
    let frameHeight = 56
    /** The menu was turned down on this page: it no longer opens by itself. */
    let dismissed = false
    let saveFrame: HTMLIFrameElement | null = null
    let watch = 0
    let offerFrame: HTMLIFrameElement | null = null
    /** The offer was made on this page, taken or not: it is made once. */
    let offered = false
    /** The passkey request the page is waiting on, answered by passkey.html via background. */
    let passkey: { id: string } | null = null
    /** The passkey consent frame in the corner, mounted for a ceremony. */
    let passkeyFrame: HTMLIFrameElement | null = null

    // A popover sits in the top layer, above whatever the page stacks. The
    // styles are inline and important, so a page stylesheet cannot restyle it.
    const host = document.createElement('div')
    host.setAttribute('popover', 'manual')
    host.style.cssText = [
      'all: initial',
      'position: fixed',
      'inset: 0 auto auto 0',
      'width: 0',
      'height: 0',
      'margin: 0',
      'padding: 0',
      'border: 0',
      'overflow: visible',
      'background: none',
      'z-index: 2147483647',
    ]
      .map((rule) => `${rule} !important`)
      .join(';')

    const shadow = host.attachShadow({ mode: 'closed' })
    shadow.innerHTML = `
    <style>
      button, iframe { position: fixed; margin: 0; }
      [hidden] { display: none; }
      button {
        display: grid; place-items: center;
        width: ${BADGE}px; height: ${BADGE}px; padding: 0;
        border: 0; border-radius: 7px; cursor: pointer;
        background: linear-gradient(160deg, #145cff, #42c8ff); color: #101d3a;
      }
      button:hover { filter: brightness(1.08); }
      iframe {
        border: 0; border-radius: 14px; color-scheme: light dark;
        box-shadow: 0 8px 24px rgb(0 0 0 / 0.35), 0 0 0 1px rgb(127 127 127 / 0.25);
      }
    </style>
    <button type="button" tabindex="-1" hidden aria-label="Montara Pass: show logins for this site" title="Montara Pass (Alt+↓)">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
        <circle cx="12" cy="10" r="3" fill="currentColor" stroke="none" />
        <path d="M12 12v5" />
      </svg>
    </button>`
    const badge = shadow.querySelector('button')!

    type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

    const usable = (el: Control) => {
      const style = getComputedStyle(el)
      return (
        !el.disabled &&
        !('readOnly' in el && el.readOnly) &&
        style.visibility !== 'hidden' &&
        style.display !== 'none' &&
        el.getClientRects().length > 0
      )
    }

    /**
     * A password field, or the text field that goes with one: in the same form,
     * or anywhere on a page without forms. A field that says it takes a
     * username or an email counts on its own, for sign-ins that ask for the
     * password on a second step.
     */
    // ponytail: by name alone, so a newsletter box on a site with a saved login
    // counts too. Tell them apart by the form around the field if that annoys.
    const isLoginField = (target: EventTarget | null): target is HTMLInputElement => {
      if (!(target instanceof HTMLInputElement) || !usable(target)) return false
      if (target.type === 'password') return true
      if (!['text', 'email', 'tel'].includes(target.type)) return false
      if (target.type === 'email' || /user|email|login/i.test(target.autocomplete)) return true
      if (/user|email|login/i.test(`${target.name} ${target.id}`)) return true

      const scope: ParentNode = target.form ?? document
      return Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="password"]')).some(
        usable
      )
    }

    const SIGN_UP = /sign.?up|regist|join|creat|daftar|new.?(user|account)/i

    /**
     * A password field that is choosing a password rather than giving one: it
     * says so, it comes with a field to repeat it, or the form or the address
     * reads like a sign-up. The menu then offers a generated one.
     */
    const isNewPassword = (el: HTMLInputElement) => {
      if (el.type !== 'password' || el.autocomplete === 'current-password') return false
      if (el.autocomplete === 'new-password') return true

      const scope: ParentNode = el.form ?? document
      const passwords = scope.querySelectorAll<HTMLInputElement>('input[type="password"]')
      if (Array.from(passwords).filter(usable).length > 1) return true

      // getAttribute: a field named "id" or "action" hides the form's own.
      const form = ['id', 'name', 'action'].map((name) => el.form?.getAttribute(name) ?? '')
      return SIGN_UP.test(`${location.pathname} ${form.join(' ')}`)
    }

    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

    const snapshotRect = (el: Element): RectLike => {
      const r = el.getBoundingClientRect()
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      }
    }

    /** Last observed geometry for each frame, so last-moment jumps fail click checks. */
    const frameRects = new WeakMap<HTMLIFrameElement, { rect: RectLike; stableSince: number }>()

    const recordRect = (target: HTMLIFrameElement | null) => {
      if (!target || !target.isConnected) return
      const rect = snapshotRect(target)
      const prev = frameRects.get(target)
      if (prev && isRectStable(prev.rect, rect)) return
      frameRects.set(target, { rect, stableSince: performance.now() })
    }

    const place = () => {
      if (!field) return

      const rect = field.getBoundingClientRect()
      if (!field.isConnected || rect.width < 120 || rect.height < BADGE) {
        hide()
        return
      }

      badge.style.left = `${rect.right - BADGE - 8}px`
      badge.style.top = `${rect.top + (rect.height - BADGE) / 2}px`

      if (frame) {
        const width = Math.min(Math.max(rect.width, 280), 360, window.innerWidth - 16)
        const below = rect.bottom + 6
        // Under the field, unless only the space above it is tall enough.
        const fitsBelow = below + frameHeight <= window.innerHeight - 8
        const fitsAbove = rect.top - 6 - frameHeight >= 8

        frame.style.width = `${width}px`
        frame.style.height = `${frameHeight}px`
        frame.style.left = `${clamp(rect.left, 8, window.innerWidth - width - 8)}px`
        frame.style.top = `${fitsBelow || !fitsAbove ? below : rect.top - 6 - frameHeight}px`
        recordRect(frame)
      }
    }

    const shown = (el: Element, selector: string) => {
      try {
        return el.matches(selector)
      } catch {
        // No such selector here: the browser has no such top layer either.
        return false
      }
    }
    const topLayer = watchTopLayer(
      document,
      host,
      (el) => el.isConnected && (shown(el, ':popover-open') || shown(el, ':modal'))
    )

    /** (Re)enter the top layer, on top of anything the page put there since. */
    const raise = () => {
      if (!host.isConnected) document.documentElement.append(host)
      try {
        host.hidePopover()
      } catch {
        // Not shown yet.
      }
      try {
        host.showPopover()
      } catch {
        // No popover support: the z-index still applies.
      }
      topLayer.clear()
    }

    const show = (el: HTMLInputElement) => {
      if (field !== el) close()
      field = el
      badge.hidden = false
      raise()
      place()
      // The logins for the site, offered as soon as an empty field is entered,
      // unless the corner of the page is offering them already.
      if (!el.value && !dismissed && !offerShown()) open(true)
    }

    const close = () => {
      frame?.remove()
      frame = null
      frameHeight = 56
    }

    // inline.html can be framed by the page as well, so a frame made here has
    // to be told from a copy. Each one is sent a token through its own window,
    // which only an extension page can receive, and sends it back with every
    // message. A copy has none to send. (The browser does not say which frame a
    // message came from: Chrome leaves the sender's frame id out here.)
    const tokens = new WeakMap<HTMLIFrameElement, string>()

    const greet = (target: HTMLIFrameElement) => {
      const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0')
      ).join('')
      tokens.set(target, token)
      target.addEventListener('load', () =>
        target.contentWindow?.postMessage({ montaraPassFrame: token }, new URL(FRAME_URL).origin)
      )
    }

    /** Take the host out of the page once nothing in it is left to show. */
    const release = () => {
      const nothingShown = !field && !saveFrame && !offerFrame && !passkeyFrame
      if (nothingShown) host.remove()
    }

    const hide = () => {
      close()
      field = null
      badge.hidden = true
      // The prompts live in the same host and outlast the field.
      release()
    }

    /** @param auto opened by the focus alone, not by the badge or the keyboard */
    const open = (auto = false) => {
      if (frame || !field) return

      frame = document.createElement('iframe')
      greet(frame)
      const flags = [auto && 'auto', isNewPassword(field) && 'new'].filter(Boolean)
      frame.src = `${FRAME_URL}#${flags.join(',')}`
      frame.title = 'Montara Pass'
      // Nobody asked for it, so it stays out of sight until the menu says it
      // has a login to offer. Transparent rather than empty: see offerSave.
      if (auto) frame.style.cssText = 'opacity: 0; pointer-events: none'
      shadow.append(frame)
      raise()
      place()
    }

    const readStyle = (el: Element) => {
      const style = getComputedStyle(el)
      return {
        opacity: style.opacity,
        visibility: style.visibility,
        display: style.display,
        filter: style.filter,
        clipPath: style.clipPath,
        maskImage: style.maskImage,
        webkitMaskImage: style.getPropertyValue('-webkit-mask-image') || 'none',
        mixBlendMode: style.mixBlendMode,
        transform: style.transform,
        scale: style.getPropertyValue('scale') || 'none',
        translate: style.getPropertyValue('translate') || 'none',
        rotate: style.getPropertyValue('rotate') || 'none',
        zoom: style.getPropertyValue('zoom') || '1',
        pointerEvents: style.pointerEvents,
      }
    }

    /**
     * Synchronous visibility check: verifies the frame, host, and all DOM
     * ancestors have unredressed CSS, the rect is unclipped and stable, and
     * center + four corners all hit `host`.
     */
    const checkVisibleNow = (target: HTMLIFrameElement | null): boolean => {
      if (!target || !target.isConnected || !host.isConnected) return false

      // The page put something in the top layer after us: it may cover the
      // frame while letting clicks through. This click does not count; the
      // frame goes back on top for the next one.
      if (topLayer.covered()) {
        raise()
        return false
      }

      if (!isStyleUnredressed(readStyle(target), true)) return false

      for (let el: Element | null = host; el; el = el.parentElement) {
        if (!isStyleUnredressed(readStyle(el), el === host)) return false
      }

      const rect = snapshotRect(target)
      if (!isRectUnclipped(rect, { width: window.innerWidth, height: window.innerHeight })) {
        return false
      }

      const recorded = frameRects.get(target)
      if (
        !recorded ||
        !isRectStable(recorded.rect, rect) ||
        performance.now() - recorded.stableSince < MIN_RECT_STABLE_MS
      ) {
        return false
      }

      return samplePoints(rect).every(([x, y]) => document.elementFromPoint(x, y) === host)
    }

    /**
     * Whether a frame is genuinely visible and stable across an animation frame
     * so a page cannot fade, clip, mask, transform, cover, or shift it right
     * before a user click.
     */
    const isVisible = async (target: HTMLIFrameElement | null): Promise<boolean> => {
      if (!checkVisibleNow(target)) return false
      const before = snapshotRect(target!)
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      if (!checkVisibleNow(target)) return false
      return isRectStable(before, snapshotRect(target!))
    }

    const toBackground = (message: object): Promise<unknown> =>
      // The extension was updated or removed under a page that is still open.
      chrome.runtime.sendMessage(message).catch(() => undefined)

    /** Frame the save prompt, if a login submitted in this tab is waiting. */
    const offerSave = async () => {
      if (saveFrame || (await toBackground({ type: 'save:pending' })) !== true) return

      saveFrame = document.createElement('iframe')
      greet(saveFrame)
      saveFrame.src = `${FRAME_URL}#save`
      saveFrame.title = 'Montara Pass: save to the vault'
      // Out of sight until the prompt reports a height: it has nothing to show
      // for a login the vault already has. Transparent rather than empty: a
      // browser does not lay out a frame without area, which would then never
      // report one.
      saveFrame.style.cssText =
        'top: 16px; right: 16px; width: min(340px, calc(100vw - 32px)); height: 120px; opacity: 0; pointer-events: none'
      shadow.append(saveFrame)
      raise()
    }

    const closeSave = () => {
      saveFrame?.remove()
      saveFrame = null
      release()
    }

    const offerShown = () => !!offerFrame && offerFrame.style.opacity === '1'

    /**
     * Frame the logins the vault has for this site, if the page asks for one:
     * it has a password field that is not choosing a new password, or a field
     * that says it takes a username. Any other email box is not a sign-in.
     */
    // ponytail: looked for when the page arrives and once more a little later,
    // for forms a script draws. A sign-in a single-page app brings up after
    // that is not noticed here; the menu under its field still offers the same.
    const offerLogins = () => {
      if (offered || saveFrame || passkeyFrame) return

      const asks = Array.from(document.querySelectorAll('input'))
        .filter(usable)
        .some((el) =>
          el.type === 'password'
            ? !isNewPassword(el)
            : ['text', 'email', 'tel'].includes(el.type) && /username/i.test(el.autocomplete)
        )
      if (!asks) return
      offered = true

      offerFrame = document.createElement('iframe')
      greet(offerFrame)
      offerFrame.src = `${FRAME_URL}#offer`
      offerFrame.title = 'Montara Pass: logins for this site'
      // Out of sight until it reports a height, as the save prompt is: locked,
      // signed out or with no login for the site, it has nothing to show.
      offerFrame.style.cssText =
        'top: 16px; right: 16px; width: min(340px, calc(100vw - 32px)); height: 120px; opacity: 0; pointer-events: none'
      shadow.append(offerFrame)
      raise()
    }

    const closeOffer = () => {
      offerFrame?.remove()
      offerFrame = null
      release()
    }

    /** Frame the passkey consent for a ceremony the background script began. */
    const mountPasskey = (ceremonyId: string) => {
      closePasskeyFrame()
      // The corner is busy now: an offer out there can go.
      closeOffer()

      passkeyFrame = document.createElement('iframe')
      greet(passkeyFrame)
      passkeyFrame.src = `${chrome.runtime.getURL('passkey.html')}?id=${encodeURIComponent(ceremonyId)}`
      passkeyFrame.title = 'Montara Pass: passkey'
      // Out of sight until it reports a height, as the save prompt is.
      passkeyFrame.style.cssText =
        'top: 16px; right: 16px; width: min(340px, calc(100vw - 32px)); height: 120px; opacity: 0; pointer-events: none'
      shadow.append(passkeyFrame)
      raise()
    }

    const closePasskeyFrame = () => {
      passkeyFrame?.remove()
      passkeyFrame = null
      release()
    }

    /**
     * Answer the page's request for a passkey, if one is waiting.
     * An empty answer leaves the request to the browser.
     */
    const closePasskey = (answer: object = {}) => {
      if (passkey) {
        window.postMessage({ montaraPass: 'passkey:answer', id: passkey.id, ...answer }, ORIGIN)
      }
      passkey = null
    }

    /** A message from passkey-page.content.ts, which anything in the page can send as well. */
    const onPageMessage = async (message: {
      montaraPass?: unknown
      id?: unknown
      kind?: unknown
    }) => {
      if (typeof message.id !== 'string') return

      if (message.montaraPass === 'passkey:cancel' && passkey?.id === message.id) {
        const cancelledId = passkey.id
        passkey = null
        void toBackground({ type: 'passkey:cancel', id: cancelledId })
        return
      }
      if (message.montaraPass !== 'passkey:ask') return

      const request = { ...message, id: message.id }
      // Whether a site can keep a passkey here at all, rather than a request for one.
      const asking = message.kind === 'available'
      if (asking) {
        const available = (await toBackground({ type: 'passkey:available' })) === true
        window.postMessage({ montaraPass: 'passkey:answer', id: request.id, available }, ORIGIN)
        return
      }

      // One at a time: an older request goes back to the browser and its popup closes.
      if (passkey) {
        const prevId = passkey.id
        closePasskey()
        void toBackground({ type: 'passkey:cancel', id: prevId })
      }
      passkey = request

      // Hand off to background.ts, which asks for the consent frame
      // (passkey.html) to be mounted in the page's corner.
      const res = (await toBackground({ type: 'passkey:begin', request })) as
        | { started?: boolean }
        | undefined
      // Called off, or replaced, in the meantime.
      if (passkey !== request) return
      if (!res?.started) closePasskey()
    }

    /** The form around what sent it: the form itself, a button or a field in it. */
    const formOf = (target: EventTarget | null) => {
      if (target instanceof HTMLFormElement) return target
      if (target instanceof HTMLButtonElement || target instanceof HTMLInputElement) {
        return target.form
      }
      if (target instanceof Element) return target.closest('form')
      return null
    }

    /**
     * Pass on the login in the page's form, if it holds one. Called when the
     * form looks like it is being sent.
     */
    // ponytail: any button press on a page with a filled password field counts
    // as sending it, so a sign-up the site then refuses is offered too. Telling
    // them apart means watching the response; add it if the prompt gets noisy.
    /** @param target what sent the form: the form, a button or a field in it */
    const capture = (target: EventTarget | null) => {
      const inputs = Array.from(document.querySelectorAll('input')).filter(usable)
      // A form that was sent is read for its own password: a filled sign-in
      // elsewhere on the page does not make a checkout a login. Without a
      // form, the page's.
      const sent = formOf(target)
      const passwords = inputs.filter(
        (el) => el.type === 'password' && el.value && (!sent || el.form === sent)
      )
      if (passwords.length === 0) return captureDetails(target)

      // Signing in by hand: the logins on offer are no longer wanted, and the
      // corner is free for the prompt that asks to save this one.
      closeOffer()

      // A sign-up asks for the password twice and a change of password asks for
      // the old one first: the last field holds the one that counts.
      const password = passwords[passwords.length - 1]
      const first = passwords[0]
      const scope = first.form ? inputs.filter((el) => el.form === first.form) : inputs
      const before = scope
        .slice(0, scope.indexOf(first))
        .filter((el) => ['text', 'email', 'tel'].includes(el.type) && el.value)
        .reverse()
      // The email or username, rather than whatever name field is closest.
      const username =
        before.find((el) => el.type === 'email' || /username|email/.test(el.autocomplete)) ??
        before[0]

      void toBackground({
        type: 'save:capture',
        username: username?.value ?? '',
        password: password.value,
      })
      offerWhenGone(password)
    }

    /**
     * Pass on the card in the form being sent, or else the contact, if it holds
     * one. A checkout with both is asked about the card. Only the form around
     * what sent it is read: a search box elsewhere is no part of it.
     */
    // ponytail: a card typed into a payment provider's frame (Stripe and the
    // like) is out of reach: the script runs in the top frame only.
    // ponytail: without a form around what sent it, the whole page is read,
    // for checkouts that a script sends without a <form>.
    const captureDetails = (target: EventTarget | null) => {
      const form = formOf(target)
      // A form's own controls, those outside it with form= among them.
      const all = form
        ? Array.from(form.elements)
        : Array.from(document.querySelectorAll('input, select, textarea'))
      const controls = all.filter(
        (el): el is Control =>
          (el instanceof HTMLInputElement ||
            el instanceof HTMLSelectElement ||
            el instanceof HTMLTextAreaElement) &&
          usable(el) &&
          (!(el instanceof HTMLInputElement) ||
            ['text', 'email', 'tel', 'number', 'month'].includes(el.type))
      )
      const fields = controls.map((el) => ({
        autocomplete: el.getAttribute('autocomplete') ?? '',
        name: el.getAttribute('name') ?? '',
        id: el.id,
        type: el.type,
        // A month or a year picked from a list counts by its value; a country
        // is kept by its name, which the label carries.
        value: el.value,
        label:
          el instanceof HTMLSelectElement && el.value
            ? (el.selectedOptions[0]?.text ?? '')
            : undefined,
      }))
      const card = cardFrom(fields)
      const contact = card ? null : contactFrom(fields)
      if (!card && !contact) return

      void toBackground(card ? { type: 'save:card', card } : { type: 'save:contact', contact })
      offerWhenGone(controls.find((el) => el.value) ?? controls[0])
    }

    /**
     * A page that loads another one is asked about there. One that only swaps
     * the form out is asked once the field is gone.
     */
    const offerWhenGone = (el: Control) => {
      clearInterval(watch)
      let ticks = 0
      watch = window.setInterval(() => {
        const gone = !el.isConnected || !usable(el)
        // Gone, or still there after 10 seconds: either way the watch ends.
        if (gone || ++ticks >= 20) clearInterval(watch)
        if (gone) void offerSave()
      }, 500)
    }

    document.addEventListener('submit', (e) => e.isTrusted && capture(e.target), true)
    document.addEventListener(
      'click',
      (e) => {
        const pressed =
          e.target instanceof Element &&
          e.target.closest('button, input[type="submit"], [role="button"]')
        if (e.isTrusted && pressed) capture(pressed)
      },
      true
    )

    // The badge must not take the focus from the field it belongs to.
    badge.addEventListener('mousedown', (e) => e.preventDefault())
    badge.addEventListener('click', () => {
      // An unasked menu that has nothing to show yet makes way for a real one.
      if (frame && frame.style.opacity !== '0') return close()
      close()
      open()
    })

    document.addEventListener(
      'focusin',
      (e) => {
        if (isLoginField(e.target)) show(e.target)
      },
      true
    )

    document.addEventListener(
      'focusout',
      () => {
        // Once the focus has settled. Inside the menu it keeps the badge, since
        // using the menu is what moved it there.
        setTimeout(() => {
          if (document.activeElement !== field && document.activeElement !== host) hide()
        })
      },
      true
    )

    document.addEventListener(
      'mousedown',
      (e) => {
        if (frame && e.target !== host && e.target !== field) hide()
      },
      true
    )

    document.addEventListener(
      'keydown',
      (e) => {
        // A page can dispatch key events of its own.
        if (!e.isTrusted) return
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) capture(e.target)
        if (e.key === 'Escape' && frame) {
          dismissed = true
          close()
        }
        if (e.key === 'Escape' && offerShown()) closeOffer()
        // Alt+Down in the field it belongs to opens the menu again.
        const reopens = e.key === 'ArrowDown' && e.altKey && field && e.target === field
        if (reopens) {
          e.preventDefault()
          close()
          open()
          frame?.addEventListener('load', () => frame?.focus(), { once: true })
        }
      },
      true
    )

    // Typing a login by hand: the menu would only be in the way.
    document.addEventListener('input', (e) => e.isTrusted && e.target === field && close(), true)

    window.addEventListener('scroll', place, { capture: true, passive: true })
    window.addEventListener('resize', place)

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id) return

      // Passkey consent lifecycle from background.ts (never from a tab/iframe).
      if (message?.type === 'passkey:mount' && !sender.tab) {
        if (typeof message.ceremonyId === 'string' && message.ceremonyId) {
          mountPasskey(message.ceremonyId)
        }
        return
      }
      if (message?.type === 'passkey:answer' && !sender.tab) {
        closePasskeyFrame()
        if (passkey?.id === message.id) {
          closePasskey(
            typeof message.answer === 'object' && message.answer !== null ? message.answer : {}
          )
        }
        return
      }

      // Only the frames made here are heard, each on its own channel: a copy
      // the page hid under something else would otherwise have its click
      // vouched for by the one in plain sight.
      const channel = String(message?.type).split(':')[0]
      const speaker = new Map([
        ['inline', frame],
        ['save', saveFrame],
        ['offer', offerFrame],
        ['passkey', passkeyFrame],
      ]).get(channel)
      if (!speaker || typeof message.token !== 'string' || tokens.get(speaker) !== message.token) {
        return
      }

      switch (message?.type) {
        case 'inline:check':
          void isVisible(frame).then(sendResponse)
          return true
        // Asked again here: the login may have run out under an open prompt.
        case 'save:check':
          void Promise.all([toBackground({ type: 'save:pending' }), isVisible(saveFrame)]).then(
            ([pending, visible]) => sendResponse(pending === true && visible)
          )
          // The answer comes later.
          return true
        case 'save:resize':
          if (saveFrame && message.height > 0) {
            saveFrame.style.height = `${clamp(Number(message.height), 40, window.innerHeight - 32)}px`
            saveFrame.style.opacity = '1'
            saveFrame.style.pointerEvents = 'auto'
            recordRect(saveFrame)
          }
          break
        case 'save:close':
          closeSave()
          break
        case 'offer:check':
          void isVisible(offerFrame).then(sendResponse)
          return true
        case 'offer:resize':
          if (offerFrame && message.height > 0) {
            offerFrame.style.height = `${clamp(Number(message.height), 40, Math.min(MAX_HEIGHT, window.innerHeight - 32))}px`
            offerFrame.style.opacity = '1'
            offerFrame.style.pointerEvents = 'auto'
            recordRect(offerFrame)
            // The same logins, opened unasked under the field, would say it twice.
            if (frame?.src.split('#')[1]?.includes('auto')) close()
          }
          break
        case 'offer:close':
          closeOffer()
          break
        case 'passkey:check':
          void isVisible(passkeyFrame).then(sendResponse)
          return true
        case 'passkey:resize':
          if (passkeyFrame && message.height > 0) {
            passkeyFrame.style.height = `${clamp(Number(message.height), 40, window.innerHeight - 32)}px`
            passkeyFrame.style.opacity = '1'
            passkeyFrame.style.pointerEvents = 'auto'
            recordRect(passkeyFrame)
          }
          break
        case 'passkey:close':
          closePasskeyFrame()
          break
        case 'inline:resize':
          frameHeight = clamp(Number(message.height) || 0, 40, MAX_HEIGHT)
          place()
          break
        case 'inline:show':
          if (frame) {
            frame.style.opacity = frame.style.pointerEvents = ''
            recordRect(frame)
          }
          break
        // Nothing to offer after all: the badge stays for whoever wants to look.
        case 'inline:quiet':
          close()
          if (document.activeElement !== field) hide()
          break
        case 'inline:close': {
          const last = field
          dismissed = true
          hide()
          if (message.refocus) last?.focus()
          break
        }
      }
    })

    // A field that already has the focus when the script arrives.
    if (isLoginField(document.activeElement)) show(document.activeElement)

    // A login submitted on the page before this one. Asked about first: the
    // logins for the site are not offered over it.
    void offerSave().then(() => {
      offerLogins()
      setTimeout(offerLogins, 1500)
    })

    window.addEventListener('message', (e) => {
      if (e.source === window && typeof e.data === 'object' && e.data !== null) {
        void onPageMessage(e.data)
      }
    })
    // passkey-page.content.ts holds its requests until it hears this.
    window.postMessage({ montaraPass: 'passkey:ready' }, ORIGIN)
  },
})
