import json
import sys

import gi

gi.require_version("Gtk", "3.0")
from gi.repository import GLib, Gtk

actions = json.loads(sys.argv[1])
GLib.set_application_name("Montara Pass")
window = Gtk.Window(title="Montara Pass")
window.set_border_width(12)
buttons = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
window.add(buttons)
menu = Gtk.Menu()


def dialog(message, confirm=False, code=False):
    box = Gtk.MessageDialog(transient_for=window, modal=True,
                            title="Montara Pass", text=message,
                            buttons=Gtk.ButtonsType.OK_CANCEL if confirm else Gtk.ButtonsType.OK)
    if code:
        entry = Gtk.Entry(activates_default=True, placeholder_text="Profile code", max_length=64)
        box.get_message_area().pack_end(entry, False, False, 0)
        entry.show()
        box.set_default_response(Gtk.ResponseType.OK)
    elif confirm:
        box.get_widget_for_response(Gtk.ResponseType.OK).set_label("Forget all")
        box.set_default_response(Gtk.ResponseType.CANCEL)
    else:
        for label in box.get_message_area().get_children():
            if isinstance(label, Gtk.Label):
                label.set_selectable(True)
    response = box.run()
    value = entry.get_text() if code else "confirmed"
    box.destroy()
    return value if response == Gtk.ResponseType.OK else None


def activate(widget, index):
    action = actions[index]
    value = ""
    if action["Prompt"]:
        value = dialog(action["Prompt"], True, action["Command"] in ("approve", "revoke"))
        if value is None:
            return
    print(json.dumps({"Index": index, "Input": value}), flush=True)
    if action["Command"] == "quit":
        Gtk.main_quit()
        return
    reply = sys.stdin.readline()
    if not reply:
        Gtk.main_quit()
        return
    if json.loads(reply):
        dialog(json.loads(reply))


for index, action in enumerate(actions):
    item = Gtk.MenuItem(label=action["Label"])
    item.connect("activate", activate, index)
    menu.append(item)
    button = Gtk.Button(label=action["Label"])
    button.connect("clicked", activate, index)
    buttons.pack_start(button, False, False, 0)
menu.show_all()
window.connect("delete-event", lambda widget, event: activate(widget, len(actions) - 1))

# Keep the controls accessible even on desktops without a tray host.
try:
    gi.require_version("AyatanaAppIndicator3", "0.1")
    from gi.repository import AyatanaAppIndicator3 as App
except (ValueError, ImportError):
    icon = Gtk.StatusIcon.new_from_icon_name("dialog-password")
    icon.set_tooltip_text("Montara Pass")
    icon.connect("activate", lambda *_: menu.popup_at_pointer(None))
    icon.connect("popup-menu", lambda *_: menu.popup_at_pointer(None))
    icon.connect("notify::embedded", lambda *_: window.set_visible(not icon.is_embedded()))
    connected = icon.is_embedded
else:
    icon = App.Indicator.new("montara-pass", "dialog-password", App.IndicatorCategory.APPLICATION_STATUS)
    icon.set_title("Montara Pass")
    icon.set_menu(menu)
    icon.connect("connection-changed", lambda _, active: window.set_visible(not active))
    icon.set_status(App.IndicatorStatus.ACTIVE)
    connected = lambda: icon.props.connected

buttons.show_all()
GLib.timeout_add(1500, lambda: window.set_visible(not connected()))
GLib.io_add_watch(sys.stdin, GLib.IO_HUP, lambda *_: Gtk.main_quit())
Gtk.main()
