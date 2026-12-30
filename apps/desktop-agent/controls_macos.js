// oxlint-disable-next-line no-unused-vars -- embedded with vault_macos.js by the agent
function vaultControls(actions, target) {
  function add(parent, kind, x, y, w, h) {
    const view = kind.alloc.initWithFrame($.NSMakeRect(x, y, w, h))
    parent.addSubview(view)
    return view
  }
  function label(parent, title, x, y, w, size) {
    const field = add(parent, $.NSTextField, x, y, w, (size || 13) + 8)
    field.editable = false
    field.bezeled = false
    field.drawsBackground = false
    field.stringValue = title
    if (size) field.font = $.NSFont.boldSystemFontOfSize(size)
    else field.textColor = $.NSColor.secondaryLabelColor
    return field
  }
  function button(parent, title, x, y, w, action) {
    const control = add(parent, $.NSButton, x, y, w, 32)
    control.bezelStyle = $.NSBezelStyleRounded
    control.title = title
    control.tag = actions.push(action) - 1
    control.target = target
    control.action = 'activate:'
    return control
  }
  function field(parent, x, y, w, secure) {
    const control = add(parent, secure ? $.NSSecureTextField : $.NSTextField, x, y, w, 26)
    control.bezelStyle = $.NSTextFieldRoundedBezel
    control.cell.usesSingleLineMode = true
    control.cell.scrollable = true
    control.font = $.NSFont.systemFontOfSize(14)
    return control
  }
  function read(control) {
    return ObjC.unwrap(control.stringValue)
  }
  function secret(parent, x, y, w, caption) {
    const hidden = field(parent, x, y, w - 46, true)
    const plain = field(parent, x, y, w - 46, false)
    plain.hidden = true
    let active = hidden
    const toggle = button(parent, '', x + w - 44, y - 3, 44, () => {
      const value = read(active)
      active.stringValue = ''
      active.hidden = true
      active = active === hidden ? plain : hidden
      active.hidden = false
      active.stringValue = value
      updateEye()
    })
    function updateEye() {
      const label = (active === hidden ? 'Show ' : 'Hide ') + caption
      toggle.toolTip = label
      toggle.setAccessibilityLabel(label)
      try {
        toggle.image = $.NSImage.imageWithSystemSymbolNameAccessibilityDescription(
          active === hidden ? 'eye' : 'eye.slash',
          label
        )
      } catch {
        toggle.title = active === hidden ? 'Show' : 'Hide'
      }
    }
    updateEye()
    return {
      get: () => read(active),
      set(value, editable) {
        plain.hidden = true
        plain.stringValue = ''
        hidden.hidden = false
        hidden.stringValue = value
        hidden.editable = plain.editable = editable
        active = hidden
        updateEye()
      },
    }
  }

  return { add, label, button, field, read, secret }
}
