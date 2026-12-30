import json, base64, os
import sys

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


class Vault:
    def __init__(self):
        self.window = Gtk.Window(title="Montara Pass", default_width=930, default_height=750)
        loader = GdkPixbuf.PixbufLoader.new_with_type("png")
        loader.write(base64.b64decode(os.environ["MONTARA_ICON"]))
        loader.close()
        logo = loader.get_pixbuf()
        self.window.set_icon(logo)
        self.defaults = {}
        self.window.connect("destroy", lambda *_: Gtk.main_quit())
        self.layout = column(0)
        self.layout.set_name("vault-layout")
        self.window.add(self.layout)
        bar = add(self.layout, Gtk.Box(spacing=8, margin=14))
        add(bar, Gtk.Image.new_from_pixbuf(logo.scale_simple(32, 32, GdkPixbuf.InterpType.BILINEAR)))
        label(bar, "Montara Pass", "heading")
        label(bar, os.environ["MONTARA_VERSION"], "dim-label")
        self.actions = add(bar, Gtk.Box(spacing=6, halign=Gtk.Align.END), True)
        add(self.layout, Gtk.Separator())
        self.body = add(self.layout, column(0), True)
        self.message = label(self.layout, "", "status")
        self.pending = self.dialog = self.copied = self.deferred = None
        self.unlocked = self.dirty = False
        self.clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
        self.window.show_all()
        GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, self.receive)
        GLib.timeout_add(750, self.poll)
        self.request("status", defaults=True)

    def request(self, op, done=None, **values):
        if self.pending:
            if self.pending[0] == "status" and op != "status":
                self.deferred = lambda: self.request(op, done, **values)
                self.layout.set_sensitive(False)
            return
        self.pending = op, done
        if op == "unlock":
            self.attempt = {k: values[k] for k in ("api", "app", "email")}
        if op != "status":
            self.layout.set_sensitive(False)
            self.message.set_text("Working…")
        try:
            print(json.dumps(dict(values, op=op)), flush=True)
        except OSError:
            Gtk.main_quit()

    def receive(self, stream, condition):
        try:
            response = json.loads(stream.buffer.readline())
        except (OSError, ValueError):
            Gtk.main_quit()
            return False
        op, done = self.pending
        self.pending = None
        if op != "status":
            self.layout.set_sensitive(True)
            self.message.set_text("")
        if self.deferred:
            action, self.deferred = self.deferred, None
            self.layout.set_sensitive(True)
            if response.get("unlocked") or not self.unlocked:
                action()
                return True
        if op == "logout" and response["ok"]:
            self.defaults = {}
        if response.get("defaults"):
            self.defaults = response["defaults"]
        if not response.get("unlocked"):
            if self.unlocked or not self.body.get_children():
                self.sign_in()
        elif not self.unlocked:
            if op == "unlock":
                self.defaults = self.attempt
            self.open_vault()
        elif response["ok"] and done:
            done(response)
        if response.get("quick") and not self.dialog:
            self.window.present()
            if self.unlocked:
                self.search.grab_focus()
                self.search.select_region(0, -1)
        if response.get("warning"):
            self.message.set_text(response["warning"])
        if response.get("restart"):
            self.message.set_text("Update ready. Save your edits and close the vault to restart.")
        if not response["ok"]:
            self.message.set_text(response.get("error") or "Request failed.")
        return True

    def poll(self):
        if not self.pending:
            self.request("status")
        return True

    def sign_in(self):
        self.unlocked = self.dirty = False
        if self.dialog:
            self.dialog.destroy()
            self.dialog = None
        self.clear_clipboard()
        self.editor = self.search = self.rows = None
        clear(self.body)
        clear(self.actions)
        self.message.set_text("Vault locked")
        form = column(8)
        form.set_name("login-panel")
        form.set_margin_top(10)
        form.set_margin_bottom(10)
        form.set_halign(Gtk.Align.CENTER)
        form.set_valign(Gtk.Align.CENTER)
        form.set_size_request(462, -1)
        label(form, "Unlock your vault", "heading")
        api = field(form, "Trusted API base URL", "https://api.example.org")
        app = field(form, "App URL for browser pairing", "Optional · defaults to API URL")
        email = field(form, "Email")
        for key, widget in (("api", api), ("app", app), ("email", email)):
            widget.set_text(self.defaults.get(key, ""))
        password = field(form, "Account password", secret=True)
        master = field(form, "Vault master password", secret=True)
        code = field(form, "Account verification or recovery code", "Optional", True)

        def unlock(*_):
            if not api.get_text().strip().startswith("https://"):
                self.message.set_text("Enter a trusted HTTPS API URL without /v1.")
                return
            self.request("unlock", api=api.get_text().strip(), app=app.get_text().strip(),
                         email=email.get_text().strip(), password=password.get_text(),
                         master=master.get_text(), code=code.get_text().strip())
            for widget in (password, master, code):
                widget.set_text("")
                widget.reveal.set_active(False)

        for widget in (master, code):
            widget.connect("activate", unlock)
        button(form, "Unlock vault", unlock, "suggested-action")
        add(self.body, scroll(form), True)
        self.body.show_all()
        (password if email.get_text() else api).grab_focus()

    def open_vault(self):
        self.unlocked = True
        clear(self.body)
        button(self.actions, "Refresh", lambda: self.navigate(self.refresh))
        button(self.actions, "Lock", lambda: self.request("lock"))
        button(self.actions, "Sign out", lambda: self.request("logout"))
        split = add(self.body, Gtk.Box(), True)
        panel = add(split, column(12))
        panel.set_size_request(290, -1)
        panel.get_style_context().add_class("sidebar")
        self.total = label(panel, "All items", "heading")
        panel.set_border_width(16)
        self.search = add(panel, Gtk.SearchEntry(placeholder_text="Search vault"))
        self.rows = Gtk.ListBox(selection_mode=Gtk.SelectionMode.NONE)
        self.kind = add(panel, Gtk.ComboBoxText())
        self.kind.append("", "All types")
        for key, title in dict(TYPES, card="Card", contact="Contact", passkey="Passkey").items():
            self.kind.append(key, title)
        self.kind.set_active(0)
        self.kind.connect("changed", lambda *_: self.rows.invalidate_filter())
        self.rows.set_filter_func(lambda row: (not self.kind.get_active_id() or row.kind == self.kind.get_active_id()) and self.search.get_text().casefold() in row.key)
        self.search.connect("search-changed", lambda *_: self.rows.invalidate_filter())
        self.rows.connect("row-activated", self.select)
        add(panel, scroll(self.rows), True)
        menu = Gtk.Menu()
        for kind, title in TYPES.items():
            option = Gtk.MenuItem(label=title)
            option.connect("activate", lambda _, t=kind: self.navigate(lambda: self.edit({"type": t})))
            menu.append(option)
        menu.show_all()
        add(panel, Gtk.MenuButton(label="+  New item", popup=menu))
        add(split, Gtk.Separator(orientation=Gtk.Orientation.VERTICAL))
        self.editor = column(12)
        self.editor.set_border_width(24)
        add(split, scroll(self.editor), True)
        self.layout.show_all()
        self.search.grab_focus()
        self.refresh()

    def refresh(self):
        self.request("list", self.populate)

    def populate(self, response):
        self.dirty = False
        clear(self.rows)
        clear(self.editor)
        label(self.editor, "Your vault", "heading")
        label(self.editor, "Select an item or create a new one.", "dim-label")
        items = response.get("items") or []
        self.total.set_text("All items  ·  %d" % len(items))
        for item in items:
            row = Gtk.ListBoxRow()
            row.item_id = item["id"]
            row.kind = item["type"]
            kind = TYPES.get(item["type"], item["type"].replace("_", " ").title())
            row.key = (item["name"] + " " + kind).casefold()
            summary = column(3)
            summary.set_border_width(8)
            label(summary, item["name"], "caption")
            label(summary, kind, "dim-label")
            row.add(summary)
            self.rows.add(row)
        self.body.show_all()
        self.message.set_text("%d item%s" % (len(items), "" if len(items) == 1 else "s"))

    def confirm(self, prompt, title, action):
        dialog = self.dialog = Gtk.MessageDialog(transient_for=self.window, modal=True, text=prompt)
        dialog.add_button("Cancel", Gtk.ResponseType.CANCEL)
        dialog.add_button(title, Gtk.ResponseType.OK)
        dialog.set_default_response(Gtk.ResponseType.CANCEL)

        def respond(widget, result):
            widget.destroy()
            self.dialog = None
            if result == Gtk.ResponseType.OK and self.unlocked:
                action()

        dialog.connect("response", respond)
        dialog.show_all()

    def navigate(self, action):
        if self.dirty:
            self.confirm("Discard unsaved changes?", "Discard", action)
        else:
            action()

    def select(self, _, row):
        self.navigate(lambda: self.request("get", lambda r: self.edit(r["item"]), id=row.item_id))

    def edit(self, item):
        self.dirty = False
        self.message.set_text("")
        clear(self.editor)
        kind = item["type"]
        ident = dict(id=item.get("id", ""), revision=item.get("revision", 0))
        editable = kind in TYPES and (not ident["id"] or item.get("editable", False))
        title = TYPES.get(kind, kind.replace("_", " ").title())
        label(self.editor, title if editable else title + " · Read only", "heading")
        fields = {}

        def changed(*_):
            self.dirty = True

        def entry(key, title, hint="", secret=False):
            widget = fields[key] = field(self.editor, title, hint, secret, editable)
            widget.set_text(item.get(key) or "")
            widget.connect("changed", changed)
            return widget

        name = entry("name", "Name")
        if kind == "login":
            entry("username", "Username")
            password = entry("password", "Password", secret=True)
            tools = add(self.editor, Gtk.Box(spacing=6))
            button(tools, "Copy password", lambda: self.copy(password.get_text()))
            if editable:
                button(tools, "Generate password",
                       lambda: self.request("generate", lambda r: password.set_text(r["password"])))
            entry("url", "Website")
        elif kind == "authenticator":
            entry("totp", "Secret key", "Base32 key or otpauth:// URI", True)
            if ident["id"]:
                tools = add(self.editor, Gtk.Box(spacing=6))
                code = Gtk.Label(selectable=True)

                def expire(*_):
                    if code.timer:
                        GLib.source_remove(code.timer)
                        code.timer = None
                    code.set_text("")
                    return False

                code.timer = None
                code.connect("destroy", expire)

                def display(result):
                    expire()
                    code.set_text(result["code"])
                    code.timer = GLib.timeout_add(max(1, result["seconds"]) * 1000, expire)

                button(tools, "Get saved code", lambda: self.request("otp", display, id=ident["id"]))
                add(tools, code)

        label(self.editor, "Notes" if kind in TYPES else "Details", "caption")
        notes = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR, editable=editable,
                             left_margin=8, right_margin=8, top_margin=8, bottom_margin=8)
        buffer = notes.get_buffer()
        buffer.set_text(item.get("notes") or "")
        buffer.connect("changed", changed)
        view = add(self.editor, scroll(notes), True)
        view.set_shadow_type(Gtk.ShadowType.IN)
        view.set_size_request(-1, 110)
        actions = add(self.editor, Gtk.Box(spacing=8))

        def save():
            values = {key: widget.get_text() for key, widget in fields.items()}
            self.request("save", self.after_write, type=kind,
                         notes=buffer.get_text(*buffer.get_bounds(), True), **ident, **values)

        def trash():
            self.confirm("Move this item to trash?", "Move to trash",
                         lambda: self.request("trash", self.after_write, **ident))

        if editable:
            button(actions, "Save", save, "suggested-action")
        if item.get("owner"):
            button(actions, "Move to trash", trash, "destructive-action")
        self.editor.show_all()
        name.grab_focus()

    def after_write(self, _):
        self.dirty = False
        clear(self.editor)
        clear(self.rows)
        self.search.set_text("")
        self.refresh()

    def copy(self, value):
        if not value:
            return
        self.clear_clipboard()
        self.clipboard.set_text(value, -1)
        self.copied = value
        self.expiry = GLib.timeout_add_seconds(30, self.clear_clipboard)
        self.message.set_text("Password copied. Clipboard clears in 30 seconds.")

    def clear_clipboard(self):
        if self.copied is not None:
            GLib.source_remove(self.expiry)
            value, self.copied = self.copied, None
            if self.clipboard.wait_for_text() == value:
                self.clipboard.clear()
        return False


if __name__ == "__main__":
    GLib.set_application_name("Montara Pass")
    style = Gtk.CssProvider()
    style.load_from_data(b"""
        #vault-layout { background-color: @theme_base_color; }
        #login-panel { background-color: @theme_base_color; padding: 18px 24px; border-radius: 14px; border: 1px solid alpha(@theme_fg_color, .17); }
        viewport { background-color: alpha(#4270c8, .065); }
        .sidebar { background-color: alpha(@theme_fg_color, .045); }
        .sidebar list { background: transparent; }
        button.suggested-action { background: #145cff; color: white; border-color: #145cff; text-shadow: none; }
        button.suggested-action:hover { background: #0c49c8; }
        entry:focus { border-color: #145cff; box-shadow: 0 0 0 1px #145cff; }
        button, entry { min-height: 30px; }
        .heading { font-weight: 700; font-size: 18px; }
        .caption { font-weight: 600; }
        .status { padding: 9px 16px; border-top: 1px solid alpha(currentColor, .14); }
        entry, button, scrolledwindow.frame { border-radius: 7px; }
        list row { border-radius: 6px; margin: 2px; }
        list row:hover, list row:focus { background: alpha(@theme_selected_bg_color, .15); }
    """)
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), style,
                                             Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    vault = Vault()
    Gtk.main()
    vault.clear_clipboard()
