ObjC.import('AppKit')

// oxlint-disable-next-line no-unused-vars -- osascript invokes the global run handler.
function run(argv) {
  const actions = JSON.parse(argv[0])
  const app = $.NSApplication.sharedApplication
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory)
  const input = $.NSFileHandle.fileHandleWithStandardInput
  const output = $.NSFileHandle.fileHandleWithStandardOutput
  const status = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSVariableStatusItemLength)
  const env = $.NSProcessInfo.processInfo.environment
  const iconData = $.NSData.alloc.initWithBase64EncodedStringOptions(
    env.objectForKey('MONTARA_ICON'),
    0
  )
  const logo = $.NSImage.alloc.initWithData(iconData)
  logo.size = $.NSMakeSize(18, 18)
  status.button.image = logo
  status.button.toolTip = 'Montara Pass'
  const menu = $.NSMenu.alloc.initWithTitle('Montara Pass')

  function dialog(message, confirm, code) {
    const alert = $.NSAlert.alloc.init
    alert.messageText = 'Montara Pass'
    alert.informativeText = message
    const field = $.NSTextField.alloc.initWithFrame($.NSMakeRect(0, 0, 260, 24))
    if (code) {
      field.placeholderString = 'Profile code'
      alert.accessoryView = field
      alert.window.initialFirstResponder = field
    }
    alert.addButtonWithTitle(confirm && !code ? 'Cancel' : 'OK')
    if (confirm) alert.addButtonWithTitle(code ? 'Cancel' : 'Forget all')
    app.activateIgnoringOtherApps(true)
    const ok = confirm && !code ? $.NSAlertSecondButtonReturn : $.NSAlertFirstButtonReturn
    if (alert.runModal !== ok) return null
    return code ? ObjC.unwrap(field.stringValue).slice(0, 64) : 'confirmed'
  }

  function activate(sender) {
    const index = sender.tag
    const action = actions[index]
    let value = ''
    if (action.Prompt) {
      value = dialog(
        action.Prompt,
        true,
        action.Command === 'approve' || action.Command === 'revoke'
      )
      if (value === null) return
    }
    const request = JSON.stringify({ Index: index, Input: value }) + '\n'
    output.writeData($(request).dataUsingEncoding($.NSUTF8StringEncoding))
    if (action.Command === 'quit') {
      app.terminate(null)
      return
    }
    const reply = $.NSMutableData.alloc.init
    while (true) {
      const chunk = input.availableData
      if (!chunk.length) {
        app.terminate(null)
        return
      }
      reply.appendData(chunk)
      const line = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(reply, $.NSUTF8StringEncoding))
      if (line && line.endsWith('\n')) {
        if (JSON.parse(line)) dialog(JSON.parse(line), false, false)
        return
      }
    }
  }

  ObjC.registerSubclass({
    name: 'MontaraMenuTarget',
    methods: {
      'activate:': { types: ['void', ['id']], implementation: activate },
    },
  })
  const target = $.MontaraMenuTarget.alloc.init
  actions.forEach((action, index) => {
    const item = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(action.Label, 'activate:', '')
    item.target = target
    item.tag = index
    menu.addItem(item)
  })
  status.menu = menu
  return app.run
}
