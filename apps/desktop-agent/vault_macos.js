ObjC.import('AppKit')

// oxlint-disable-next-line no-unused-vars -- osascript calls run.
function run() {
  const app = $.NSApplication.sharedApplication
  app.setActivationPolicy($.NSApplicationActivationPolicyRegular)
  const input = $.NSFileHandle.fileHandleWithStandardInput
  const output = $.NSFileHandle.fileHandleWithStandardOutput
  const clipboard = $.NSPasteboard.generalPasteboard
  const win = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(
    $.NSMakeRect(0, 0, 1020, 630),
    $.NSWindowStyleMaskTitled | $.NSWindowStyleMaskClosable | $.NSWindowStyleMaskMiniaturizable,
    $.NSBackingStoreBuffered,
    false
  )
  const env = $.NSProcessInfo.processInfo.environment
  const iconData = $.NSData.alloc.initWithBase64EncodedStringOptions(
    env.objectForKey('MONTARA_ICON'),
    0
  )
  const logo = $.NSImage.alloc.initWithData(iconData)
  app.applicationIconImage = logo
  const version = ObjC.unwrap(env.objectForKey('MONTARA_VERSION'))
  win.title = 'Montara Pass  ·  ' + version
  let defaults = {}
  let kindIndex = 0
  win.releasedWhenClosed = false
  const actions = []
  let unlocked = false
  let items = []
  let current = null
  let page = 0
  let copied = null
  let expires = 0
  let lastPoll = 0
  let query = ''

  function clearCopy() {
    if (copied && clipboard.changeCount === copied.version) void clipboard.clearContents
    copied = null
  }

  function copy(value) {
    if (!value) return
    void clipboard.clearContents
    if (!clipboard.setStringForType($(value), $.NSPasteboardTypeString)) {
      message.stringValue = 'Copy failed.'
      return false
    }
    copied = { version: clipboard.changeCount, until: Date.now() + 30000 }
    message.stringValue = 'Copied. Clipboard clears in 30 seconds.'
    return true
  }

  function request(body) {
    output.writeData($(JSON.stringify(body) + '\n').dataUsingEncoding($.NSUTF8StringEncoding))
    const reply = $.NSMutableData.alloc.init
    while (true) {
      const chunk = input.availableData
      if (!chunk.length) {
        clearCopy()
        app.terminate(null)
        return null
      }
      reply.appendData(chunk)
      const line = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(reply, $.NSUTF8StringEncoding))
      if (!line || !line.endsWith('\n')) continue
      const response = JSON.parse(line)
      if (response.defaults) {
        defaults = response.defaults
        setAdvanced(!defaults.api)
        for (const key of ['api', 'app', 'email']) credentials[key].set(defaults[key])
      }
      if (body.op === 'unlock' && response.ok)
        defaults = { api: body.api, app: body.app, email: body.email }
      if (response.quick) {
        win.makeKeyAndOrderFront(null)
        app.activateIgnoringOtherApps(true)
        if (unlocked && response.unlocked) search.selectText(null)
      }
      restore.hidden = forget.hidden = !response.device
      restore.title = response.device === 'verify' ? 'Use Touch ID' : 'Unlock saved vault'
      if (body.op === 'logout' || body.op === 'forget-device') {
        defaults = {}
        credentials.api.set('')
        credentials.app.set('')
        credentials.email.set('')
        setAdvanced(true)
        device.selectItemAtIndex(0)
        if (response.ok) message.stringValue = 'Saved sign-in removed.'
      }
      if (response.unlocked !== unlocked) {
        unlocked = response.unlocked
        showSession()
      }
      if (response.restart)
        message.stringValue = 'Update ready. Save your edits and close the vault to restart.'
      if (response.warning) message.stringValue = response.warning
      if (!response.ok) message.stringValue = response.error || 'Request failed.'
      return response.ok ? response : null
    }
  }

  function tick() {
    const now = Date.now()
    resetChecks(now)
    if (copied && now >= copied.until) clearCopy()
    if (expires) {
      const seconds = Math.ceil((expires - now) / 1000)
      if (seconds <= 0) clearCode()
      else countdown.stringValue = seconds + 's left'
    }
    if (now - lastPoll >= 750) {
      lastPoll = now
      request({ op: 'status' })
    }
    if (unlocked && read(search) !== query) {
      query = read(search)
      page = 0
      renderList()
    }
  }

  ObjC.registerSubclass({
    name: 'MontaraVaultTarget',
    methods: {
      'activate:': {
        types: ['void', ['id']],
        implementation(sender) {
          message.stringValue = ''
          actions[sender.tag]()
        },
      },
      'tick:': { types: ['void', ['id']], implementation: tick },
      'windowWillClose:': {
        types: ['void', ['id']],
        implementation() {
          clearCopy()
          app.terminate(null)
        },
      },
      'applicationWillTerminate:': { types: ['void', ['id']], implementation: clearCopy },
    },
  })
  const target = $.MontaraVaultTarget.alloc.init
  win.delegate = target
  app.delegate = target
  const menu = $.NSMenu.alloc.initWithTitle('Montara Pass')
  function submenu(title, commands) {
    const item = menu.addItemWithTitleActionKeyEquivalent(title, '', '')
    const sub = $.NSMenu.alloc.initWithTitle(title)
    item.submenu = sub
    commands.forEach((command) => sub.addItemWithTitleActionKeyEquivalent(...command))
  }
  submenu('Montara Pass', [
    ['Close Window', 'performClose:', 'w'],
    ['Quit Montara Pass', 'terminate:', 'q'],
  ])
  submenu('Edit', [
    ['Cut', 'cut:', 'x'],
    ['Copy', 'copy:', 'c'],
    ['Paste', 'paste:', 'v'],
    ['Select All', 'selectAll:', 'a'],
  ])
  app.mainMenu = menu

  const { add, label, button, field, read, secret, copyButton, websiteButton, resetChecks } =
    vaultControls(actions, target)
  const root = win.contentView
  const message = label(root, '', 24, 11, 812)
  message.textColor = $.NSColor.labelColor
  const panel = add(root, $.NSBox, 270, 32, 480, 593)
  panel.boxType = $.NSBoxCustom
  panel.cornerRadius = 14
  panel.borderWidth = 1
  panel.fillColor = $.NSColor.controlBackgroundColor
  panel.borderColor = $.NSColor.separatorColor
  const signIn = add(root, $.NSView, 290, 42, 440, 580)
  add(signIn, $.NSImageView, 10, 535, 38, 38).image = logo
  label(signIn, 'Montara Pass', 60, 540, 365, 26)
  const restore = button(signIn, 'Unlock saved vault', 6, 499, 236, () =>
    request({ op: 'restore' })
  )
  const forget = button(signIn, 'Forget device', 242, 499, 192, () => {
    const alert = $.NSAlert.alloc.init
    alert.messageText = 'Remove saved sign-in from this device?'
    alert.addButtonWithTitle('Cancel')
    alert.addButtonWithTitle('Forget device')
    if (alert.runModal === $.NSAlertSecondButtonReturn) request({ op: 'forget-device' })
  })
  restore.hidden = forget.hidden = true
  label(signIn, 'Device settings after sign-in', 10, 87, 420)
  const device = $.NSPopUpButton.alloc.initWithFramePullsDown($.NSMakeRect(6, 55, 428, 30), false)
  signIn.addSubview(device)
  for (const title of [
    'Manual · forget any saved session',
    'Remember this device · unlock at Mac login',
    'Remember this device · require Touch ID',
  ])
    device.addItemWithTitle(title)
  device.selectItemAtIndex(0)
  label(signIn, 'Private Macs only. Auto-unlock needs start at login.', 10, 36, 420, 11)
  const credentials = {}
  const servers = add(signIn, $.NSView, 0, 364, 440, 100)
  const advanced = button(signIn, 'Advanced settings', 6, 464, 428, () =>
    setAdvanced(servers.hidden)
  )
  const serverInfo = label(signIn, '', 10, 390, 420, 14)
  serverInfo.cell.lineBreakMode = $.NSLineBreakByTruncatingTail
  function setAdvanced(show) {
    servers.hidden = !show
    serverInfo.hidden = show
    serverInfo.stringValue = credentials.api.get() || defaults.api || 'Enter the server address'
    advanced.title = (show ? '▾  ' : '▸  ') + 'Advanced settings'
  }
  ;[
    ['api', 'API base URL (HTTPS)'],
    ['app', 'App URL (optional for browser pairing)'],
    ['email', 'Email'],
    ['password', 'Account password'],
    ['master', 'Vault master password'],
    ['code', 'Account OTP or recovery code (optional)'],
  ].forEach(([key, caption], i) => {
    const parent = i < 2 ? servers : signIn
    const y = i < 2 ? 51 - i * 50 : 444 - i * 66
    label(parent, caption, 10, y + 26, 420)
    if (i >= 3) credentials[key] = secret(signIn, 10, y, 420, caption)
    else {
      const inputField = field(parent, 10, y, 420)
      credentials[key] = {
        get: () => read(inputField),
        set: (value) => {
          inputField.stringValue = value
        },
      }
    }
  })
  function clearCredentials() {
    Object.keys(credentials).forEach((key) => credentials[key].set('', true))
  }
  const unlock = button(signIn, 'Unlock vault', 8, 0, 424, () => {
    const body = { op: 'unlock', mode: ['', 'auto', 'verify'][device.indexOfSelectedItem] }
    Object.keys(credentials).forEach((key) => {
      body[key] = credentials[key].get()
    })
    credentials.code.set('', true)
    request(body)
  })
  unlock.bezelColor = $.NSColor.systemBlueColor
  unlock.keyEquivalent = '\r'

  const rail = add(root, $.NSView, 0, 40, 160, 590)
  const vault = add(root, $.NSView, 160, 40, 860, 590)
  const sidebar = add(vault, $.NSBox, 9, 6, 306, 515)
  sidebar.boxType = $.NSBoxCustom
  sidebar.cornerRadius = 12
  sidebar.fillColor = $.NSColor.controlBackgroundColor
  sidebar.borderWidth = 0
  add(vault, $.NSImageView, 22, 533, 34, 34).image = logo
  label(vault, 'Montara Pass', 67, 533, 242, 24)
  button(vault, 'Refresh', 540, 534, 104, refresh)
  button(vault, 'Lock', 646, 534, 84, () => request({ op: 'lock' }))
  button(vault, 'Sign out', 732, 534, 108, () => request({ op: 'logout' }))
  const search = add(vault, $.NSSearchField, 22, 479, 277, 28)
  search.placeholderString = 'Search vault'
  const rows = []
  const types = {
    login: 'Login',
    secure_note: 'Secure note',
    authenticator: 'Authenticator',
    card: 'Card',
    contact: 'Contact',
    passkey: 'Passkey',
  }
  label(rail, 'Library', 18, 535, 135, 20)
  const filters = ['All items', '★ Favorites', ...Object.values(types)].map((title, index) => {
    const option = button(rail, title, 10, 478 - index * 40, 146, () => {
      kindIndex = index
      page = 0
      renderList()
    })
    option.alignment = $.NSTextAlignmentLeft
    return option
  })
  for (let index = 0; index < 10; index++) {
    const y = 433 - index * 41
    const row = button(vault, '', 18, y, 284, () => {
      const item = rows[index].item
      if (!item) return
      const response = request({ op: 'get', id: item.id })
      if (response && unlocked) edit(response.item)
    })
    row.alignment = $.NSTextAlignmentLeft
    row.cell.lineBreakMode = $.NSLineBreakByTruncatingTail
    const quick = copyButton(
      vault,
      259,
      y,
      'Copy username',
      () => rows[index].item && copy(rows[index].item.username)
    )
    rows.push({ row, quick })
  }
  const previous = button(vault, 'Back', 18, 19, 75, () => {
    page--
    renderList()
  })
  const count = label(vault, '', 106, 23, 114)
  const next = button(vault, 'Next', 224, 19, 78, () => {
    page++
    renderList()
  })
  function renderList() {
    resetChecks(Infinity)
    filters.forEach((option, index) => {
      option.bezelColor = index === kindIndex ? $.NSColor.systemBlueColor : null
    })
    const term = query.trim().toLowerCase()
    const filtered = items.filter(
      (item) =>
        (!kindIndex ||
          (kindIndex === 1 ? item.favorite : item.type === Object.keys(types)[kindIndex - 2])) &&
        (item.name + ' ' + (item.username || '') + ' ' + (types[item.type] || item.type))
          .toLowerCase()
          .includes(term)
    )
    const total = filtered.length
    page = Math.max(0, Math.min(page, Math.ceil(total / 10) - 1))
    const start = page * 10
    rows.forEach((entry, index) => {
      const item = filtered[start + index]
      entry.item = item
      entry.row.hidden = !item
      entry.quick.hidden = !(item && item.username)
      entry.row.setFrameSize($.NSMakeSize(item && item.username ? 240 : 284, 32))
      entry.row.image = null
      if (item && item.icon) {
        const data = $.NSData.alloc.initWithBase64EncodedStringOptions($(item.icon), 0)
        const image = $.NSImage.alloc.initWithData(data)
        image.size = $.NSMakeSize(20, 20)
        entry.row.image = image
        entry.row.imagePosition = $.NSImageLeft
      }
      entry.row.title = item
        ? (item.favorite ? '★ ' : '') +
          (item.name || 'Untitled') +
          '  ·  ' +
          (item.username || types[item.type] || item.type)
        : ''
      entry.row.font =
        item && current && current.id === item.id
          ? $.NSFont.boldSystemFontOfSize(13)
          : $.NSFont.systemFontOfSize(13)
    })
    previous.enabled = page > 0
    next.enabled = start + 10 < total
    count.stringValue = total
      ? start + 1 + '–' + Math.min(start + 10, total) + ' of ' + total
      : 'No items'
  }

  label(vault, 'New', 335, 481, 50, 14)
  ;['login', 'secure_note', 'authenticator'].forEach((type, i) => {
    button(vault, types[type], 385 + 151 * i, 476, 149, () =>
      edit({ type, id: '', revision: 0, editable: true })
    )
  })
  const hint = label(vault, 'Select an item or create one above.', 334, 404, 490, 17)
  const editor = add(vault, $.NSView, 335, 10, 500, 450)
  const heading = label(editor, '', 0, 414, 380, 19)
  let editing = false
  const change = button(editor, 'Edit', 390, 410, 110, () => edit(current, !editing))
  label(editor, 'Name', 0, 381, 490)
  const name = field(editor, 0, 352, 498)
  const login = add(editor, $.NSView, 0, 174, 500, 174)
  label(login, 'Username', 0, 147, 490)
  const username = field(login, 0, 119, 452)
  copyButton(login, 454, 116, 'Copy username', () => copy(read(username)))
  label(login, 'Website', 0, 91, 490)
  const url = field(login, 0, 63, 406)
  websiteButton(login, 408, 60, url, message)
  copyButton(login, 454, 60, 'Copy website', () => copy(read(url)))
  label(login, 'Password', 0, 35, 490)
  const password = secret(login, 0, 6, 354, 'password')
  copyButton(login, 354, 3, 'Copy password', () => copy(password.get()))
  const generate = button(login, 'Generate', 399, 3, 101, () => {
    const response = request({ op: 'generate' })
    if (response && unlocked) password.set(response.password, true)
  })
  const auth = add(editor, $.NSView, 0, 174, 500, 174)
  label(auth, 'Secret key or otpauth URI', 0, 147, 490)
  const totp = secret(auth, 0, 119, 498, 'authenticator key')
  const showCode = button(auth, 'Get code', 0, 55, 105, () => {
    const response = request({ op: 'otp', id: current.id })
    if (response && unlocked) {
      code.stringValue = response.code
      expires = Date.now() + response.seconds * 1000
      copyCode.enabled = true
    }
  })
  const code = label(auth, '', 115, 56, 144, 21)
  const countdown = label(auth, '', 264, 58, 102)
  const copyCode = button(auth, 'Copy code', 376, 55, 122, () => copy(read(code)))
  label(auth, 'Codes use the saved key. Save changes before requesting a code.', 0, 18, 500)
  function clearCode() {
    expires = 0
    code.stringValue = countdown.stringValue = ''
    copyCode.enabled = false
  }
  const notesLabel = label(editor, 'Notes', 0, 146, 490)
  const scroll = add(editor, $.NSScrollView, 0, 52, 498, 90)
  scroll.hasVerticalScroller = true
  scroll.borderType = $.NSBezelBorder
  const notes = $.NSTextView.alloc.initWithFrame($.NSMakeRect(0, 0, 470, 90))
  notes.richText = false
  notes.font = $.NSFont.systemFontOfSize(14)
  notes.verticallyResizable = true
  notes.autoresizingMask = $.NSViewWidthSizable
  notes.textContainer.widthTracksTextView = true
  scroll.documentView = notes
  const trash = button(editor, 'Move to Trash', -4, 0, 142, () => {
    const alert = $.NSAlert.alloc.init
    alert.messageText = 'Move this item to Trash?'
    alert.informativeText = current.name
    alert.addButtonWithTitle('Cancel')
    alert.addButtonWithTitle('Move to Trash')
    if (
      alert.runModal === $.NSAlertSecondButtonReturn &&
      request({ op: 'trash', id: current.id, revision: current.revision })
    ) {
      edit(null)
      refresh()
    }
  })
  const save = button(editor, 'Save', 390, 0, 112, () => {
    const body = {
      op: 'save',
      id: current.id,
      type: current.type,
      revision: current.revision,
      name: read(name),
      notes: ObjC.unwrap(notes.string),
    }
    if (current.type === 'login') {
      body.username = read(username)
      body.password = password.get()
      body.url = read(url)
    } else if (current.type === 'authenticator') body.totp = totp.get()
    if (request(body)) {
      edit(null)
      refresh()
      if (unlocked) message.stringValue = 'Changes saved'
    }
  })
  function edit(item, editingRequested = false) {
    resetChecks(Infinity)
    win.makeFirstResponder(win)
    current = item
    editor.hidden = !item
    hint.hidden = !!item
    item = item || {}
    const canEdit = !!item.editable && ['login', 'secure_note', 'authenticator'].includes(item.type)
    editing = canEdit && (!item.id || editingRequested)
    const editable = editing
    change.hidden = !canEdit || !item.id
    change.title = editing ? 'Cancel' : 'Edit'
    if (item) {
      editor.alphaValue = 0.82
      editor.animator.alphaValue = 1
    }
    heading.stringValue = (types[item.type] || 'Item') + (editable ? '' : ' · Read only')
    name.stringValue = item.name || ''
    username.stringValue = item.username || ''
    url.stringValue = item.url || ''
    notes.string = item.notes || ''
    name.editable = username.editable = url.editable = notes.editable = editable
    for (const field of [name, username, url]) {
      field.bezeled = editable
      field.drawsBackground = editable
    }
    password.set(item.password || '', editable)
    totp.set(item.totp || '', editable)
    clearCode()
    login.hidden = item.type !== 'login'
    auth.hidden = item.type !== 'authenticator'
    showCode.enabled = !!item.id
    generate.hidden = save.hidden = !editable
    trash.hidden = !item.owner || !item.id
    const tall = login.hidden && auth.hidden
    scroll.setFrameSize($.NSMakeSize(498, tall ? 260 : 90))
    notesLabel.setFrameOrigin($.NSMakePoint(0, tall ? 316 : 146))
    renderList()
  }
  function refresh() {
    if (!unlocked) return
    const response = request({ op: 'list' })
    if (response && unlocked) {
      items = response.items
      renderList()
    }
  }
  function showSession() {
    win.makeFirstResponder(win)
    clearCredentials()
    clearCopy()
    items = []
    page = 0
    query = ''
    kindIndex = 0
    setAdvanced(!defaults.api)
    if (!unlocked)
      for (const key of ['api', 'app', 'email']) credentials[key].set(defaults[key] || '')
    search.stringValue = ''
    message.stringValue = ''
    edit(null)
    panel.hidden = signIn.hidden = unlocked
    rail.hidden = vault.hidden = !unlocked
    if (unlocked) {
      win.makeFirstResponder(search)
      refresh()
    }
  }
  showSession()
  void win.center
  win.makeKeyAndOrderFront(null)
  app.activateIgnoringOtherApps(true)
  request({ op: 'status', defaults: true })
  $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(
    0.3,
    target,
    'tick:',
    null,
    true
  )
  return app.run
}
