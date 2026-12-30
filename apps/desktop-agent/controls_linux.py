import json, base64, os
import sys
from urllib.parse import urlsplit

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("GdkPixbuf", "2.0")
gi.require_version("Gdk", "3.0")
from gi.repository import GdkPixbuf, Gdk, GLib, Gtk, Pango


TYPES = {"login": "Login", "secure_note": "Secure note", "authenticator": "Authenticator"}


def column(spacing=8):
    return Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=spacing)


def add(parent, widget, expand=False):
    parent.pack_start(widget, expand, True, 0)
    return widget


def scroll(child):
    view = Gtk.ScrolledWindow(hscrollbar_policy=Gtk.PolicyType.NEVER)
    view.add(child)
    return view


def label(parent, text, style=None):
    widget = add(parent, Gtk.Label(label=text, xalign=0, ellipsize=Pango.EllipsizeMode.END))
    if style:
        widget.get_style_context().add_class(style)
    return widget


def button(parent, title, action, style=None):
    widget = add(parent, Gtk.Button(label=title))
    widget.connect("clicked", lambda *_: action())
    if style:
        widget.get_style_context().add_class(style)
    return widget


def field(parent, title, placeholder="", secret=False, editable=True):
    group = add(parent, column(4))
    caption = label(group, title, "caption")
    row = add(group, Gtk.Box(spacing=6))
    entry = add(row, Gtk.Entry(placeholder_text=placeholder, editable=editable), True)
    caption.set_mnemonic_widget(entry)
    if secret:
        entry.set_visibility(False)
        entry.set_input_purpose(Gtk.InputPurpose.PASSWORD)
        reveal = add(row, Gtk.ToggleButton(always_show_image=True))

        def toggle(widget):
            entry.set_visibility(widget.get_active())
            icon = "view-conceal-symbolic" if widget.get_active() else "view-reveal-symbolic"
            text = ("Hide " if widget.get_active() else "Show ") + title
            widget.set_image(Gtk.Image.new_from_icon_name(icon, Gtk.IconSize.BUTTON))
            widget.set_tooltip_text(text)
            widget.get_accessible().set_name(text)

        toggle(reveal)
        reveal.connect("toggled", toggle)
        entry.reveal = reveal
    return entry


def clear(container):
    for widget in container.get_children():
        widget.destroy()


def icon_action(row, title, callback, icon=None):
    control = add(row, Gtk.Button(always_show_image=True))
    control.set_tooltip_text(title)
    control.get_accessible().set_name(title)
    control.set_size_request(40, -1)
    if icon:
        control.set_image(Gtk.Image.new_from_icon_name(icon, Gtk.IconSize.BUTTON))
    else:
        control.set_label("↗")
    control.connect("clicked", callback)
    return control


def copy_action(row, title, read, copy):
    timer = None

    def reset(*_):
        nonlocal timer
        if timer:
            GLib.source_remove(timer)
            timer = None

    def restore():
        nonlocal timer
        timer = None
        control.get_style_context().remove_class("copied")
        control.set_image(Gtk.Image.new_from_icon_name("edit-copy-symbolic", Gtk.IconSize.BUTTON))
        control.set_tooltip_text(title)
        return False

    def clicked(widget):
        nonlocal timer
        if not copy(read()):
            return
        reset()
        widget.set_image(Gtk.Image.new_from_icon_name("object-select-symbolic", Gtk.IconSize.BUTTON))
        widget.get_style_context().add_class("copied")
        widget.set_tooltip_text("Copied")
        timer = GLib.timeout_add(2000, restore)

    control = icon_action(row, title, clicked, "edit-copy-symbolic")
    control.connect("destroy", reset)
    return control


def open_site(address, window, message):
    try:
        url = address.strip()
        parsed = urlsplit(url)
        if (parsed.scheme not in ("https", "http") or not parsed.hostname or
                parsed.username is not None or any(c.isspace() or ord(c) < 32 for c in url)):
            raise ValueError()
        Gtk.show_uri_on_window(window, url, Gtk.get_current_event_time())
    except (ValueError, GLib.Error):
        message.set_text("Cannot open website. Use a valid HTTP or HTTPS address.")


def install_style():
    style = Gtk.CssProvider()
    style.load_from_data(b"""
        #vault-layout { background-color: @theme_base_color; }
        #login-panel { background-color: @theme_base_color; padding: 18px 24px; border-radius: 14px; border: 1px solid alpha(@theme_fg_color, .17); }
        viewport { background-color: alpha(#4270c8, .065); }
        button.copied image { color: #16a34a; }
        .badge { background-color: alpha(#4270ff, .15); min-width: 32px; min-height: 32px; font-weight: bold; border-radius: 9px; }
        .sidebar .heading { color: white; margin: 5px 0 10px 8px; }
        .sidebar button { background: transparent; border-color: transparent; box-shadow: none; color: #dce7ff; text-shadow: none; }
        .sidebar button:hover { background: #1e3160; }
        .sidebar button:checked { background: #145cff; color: white; }
        entry.reading { background: transparent; border-color: transparent; box-shadow: none; padding-left: 0; font-size: 15px; }
        list row:selected, list row:selected:hover { background: alpha(#4270ff, .18); color: @theme_fg_color; }
        button, list row { transition: background-color 140ms ease-out; }
        .sidebar { background-color: #101d3a; padding: 14px 12px; }
        .sidebar list { background: transparent; }
        button.trash-link { background: transparent; color: #dc4545; border-color: transparent; box-shadow: none; text-shadow: none; }
        button.trash-link:hover { background: alpha(#dc4545, .12); }
        button.suggested-action { background: #145cff; color: white; border-color: #145cff; text-shadow: none; }
        button.suggested-action:hover { background: #0c49c8; }
        entry:focus { border-color: #145cff; box-shadow: 0 0 0 1px #145cff; }
        button, entry { min-height: 30px; }
        .heading { font-weight: 700; font-size: 18px; }
        .caption { font-weight: 600; }
        .status { padding: 9px 16px; border-top: 1px solid alpha(currentColor, .14); }
        .sidebar button:focus { border-color: #4270ff; }
        entry, button, scrolledwindow.frame { border-radius: 7px; }
        list row { border-radius: 6px; margin: 2px; }
        list row:hover, list row:focus { background: alpha(@theme_selected_bg_color, .15); }
    """)
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), style,
                                             Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
