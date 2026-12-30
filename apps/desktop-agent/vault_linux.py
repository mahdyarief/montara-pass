# The desktop agent embeds controls_linux.py before this script.
class Vault:
    def __init__(self):
        self.window = Gtk.Window(title="Montara Pass", default_width=930, default_height=750)
        loader = GdkPixbuf.PixbufLoader.new_with_type("png")
        loader.write(base64.b64decode(os.environ["MONTARA_ICON"]))
        loader.close()
        logo = loader.get_pixbuf()
        self.window.set_icon(logo)
        self.logo = logo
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
        if op in ("save", "trash"):
            self.last_write = op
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
        brand = add(form, Gtk.Box(spacing=12))
        add(brand, Gtk.Image.new_from_pixbuf(self.logo.scale_simple(44, 44, GdkPixbuf.InterpType.BILINEAR)))
        label(brand, "Unlock your vault", "heading")
        advanced = add(form, Gtk.Expander())
        server = column(6)
        advanced.add(server)
        api = field(server, "Trusted API base URL", "https://api.example.org")
        app = field(server, "App URL for browser pairing", "Optional · defaults to API URL")
        email = field(form, "Email")
        for key, widget in (("api", api), ("app", app), ("email", email)):
            widget.set_text(self.defaults.get(key, ""))
        def server_caption(*_):
            advanced.set_label("Advanced settings  ·  " + (api.get_text() or "Server"))
        server_caption()
        api.connect("changed", server_caption)
        advanced.set_expanded(not api.get_text())
        password = field(form, "Account password", secret=True)
        master = field(form, "Vault master password", secret=True)
        code = field(form, "Account verification or recovery code", "Optional", True)

        def unlock(*_):
            if not api.get_text().strip().startswith("https://"):
                advanced.set_expanded(True)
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
        rail = add(split, column(6))
        rail.set_size_request(164, -1)
        rail.get_style_context().add_class("sidebar")
        label(rail, "Library", "heading")
        panel = add(split, column(12))
        panel.set_size_request(296, -1)
        self.section = "All items"
        self.total = label(panel, "All items", "heading")
        panel.set_border_width(16)
        self.search = add(panel, Gtk.SearchEntry(placeholder_text="Search vault"))
        self.rows = Gtk.ListBox(selection_mode=Gtk.SelectionMode.SINGLE)
        self.type_key = ""
        self.filters = {}
        def choose(widget, key, title):
            if widget.get_active():
                self.type_key, self.section = key, title
                self.rows.invalidate_filter()
                self.update_count()
        first = None
        for key, title in {"": "All items", "favorite": "★  Favorites", "login": "Logins",
                           "passkey": "Passkeys", "authenticator": "Authenticator",
                           "secure_note": "Secure notes", "card": "Cards", "contact": "Contacts"}.items():
            option = add(rail, Gtk.RadioButton.new_with_label_from_widget(first, title))
            if first is None:
                first = option
            option.set_mode(False)
            option.get_child().set_xalign(0)
            option.connect("toggled", choose, key, title)
            self.filters[key] = option
        self.rows.set_filter_func(self.matches)
        self.search.connect("search-changed", lambda *_: (self.rows.invalidate_filter(), self.update_count()))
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

    def matches(self, row):
        return (not self.type_key or self.type_key == row.kind or
                (self.type_key == "favorite" and row.favorite)) and self.search.get_text().casefold() in row.key

    def update_count(self):
        count = sum(self.matches(row) for row in self.rows.get_children())
        self.total.set_text(f"{self.section}  ·  {count}")

    def refresh(self):
        self.request("list", self.populate)

    def populate(self, response):
        self.dirty = False
        clear(self.rows)
        clear(self.editor)
        label(self.editor, "Your vault", "heading")
        label(self.editor, "Select an item or create a new one.", "dim-label")
        items = response.get("items") or []

        for item in items:
            row = Gtk.ListBoxRow()
            row.item_id = item["id"]
            row.kind = item["type"]
            kind = TYPES.get(item["type"], item["type"].replace("_", " ").title())
            row.favorite = item.get("favorite", False)
            user = item.get("username", "")
            row.key = (item["name"] + " " + user + " " + kind).casefold()
            line = Gtk.Box(spacing=10, margin=9)
            if item.get("icon"):
                loader = GdkPixbuf.PixbufLoader.new_with_type("png")
                loader.write(base64.b64decode(item["icon"]))
                loader.close()
                add(line, Gtk.Image.new_from_pixbuf(loader.get_pixbuf().scale_simple(32, 32, GdkPixbuf.InterpType.BILINEAR)))
            else:
                badge = label(line, (item["name"] or kind)[0].upper(), "badge")
                badge.set_xalign(.5)
            summary = add(line, column(3), True)
            label(summary, ("★  " if row.favorite else "") + (item["name"] or "Untitled"), "caption")
            label(summary, user or kind, "dim-label")
            if user:
                copy_action(line, "Copy username", lambda text=user: text, self.copy)
            row.add(line)
            self.rows.add(row)
        self.body.show_all()
        self.update_count()
        self.message.set_text(getattr(self, "feedback", "") or "Vault refreshed")
        self.feedback = ""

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

    def edit(self, item, editing=False):
        self.dirty = False
        self.message.set_text("")
        clear(self.editor)
        kind = item["type"]
        ident = dict(id=item.get("id", ""), revision=item.get("revision", 0))
        can_edit = kind in TYPES and (not ident["id"] or item.get("editable", False))
        editable = can_edit and (editing or not ident["id"])
        title = TYPES.get(kind, kind.replace("_", " ").title())
        header = add(self.editor, Gtk.Box(spacing=8))
        label(header, item.get("name") or "New " + title, "heading").set_hexpand(True)
        if can_edit and ident["id"]:
            button(header, "Cancel" if editing else "Edit", lambda: self.edit(item, not editing))
        fields = {}

        def changed(*_):
            self.dirty = True

        def entry(key, title, hint="", secret=False):
            widget = fields[key] = field(self.editor, title, hint, secret, editable)
            widget.set_text(item.get(key) or "")
            if not editable:
                widget.get_style_context().add_class("reading")
            widget.connect("changed", changed)
            return widget

        if editable:
            name = entry("name", "Name")
        else:
            label(self.editor, title, "dim-label")
            add(self.editor, Gtk.Separator())
        if kind == "login":
            username = entry("username", "Username")
            password = entry("password", "Password", secret=True)
            copy_action(username.get_parent(), "Copy username", username.get_text, self.copy)
            copy_action(password.get_parent(), "Copy password", password.get_text, self.copy)
            if editable:
                button(self.editor, "Generate password",
                       lambda: self.request("generate", lambda r: password.set_text(r["password"])))
            if editable or item.get("url"):
                url = entry("url", "Website")
                icon_action(url.get_parent(), "Open website",
                            lambda _: open_site(url.get_text(), self.window, self.message))
                copy_action(url.get_parent(), "Copy website", url.get_text, self.copy)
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

        if editable or item.get("notes"):
            label(self.editor, "Notes" if kind in TYPES else "Details", "caption")
        notes = Gtk.TextView(wrap_mode=Gtk.WrapMode.WORD_CHAR, editable=editable,
                             left_margin=8, right_margin=8, top_margin=8, bottom_margin=8)
        buffer = notes.get_buffer()
        buffer.set_text(item.get("notes") or "")
        buffer.connect("changed", changed)
        view = add(self.editor, scroll(notes), True)
        if not editable and not item.get("notes"):
            view.set_no_show_all(True)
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
            button(actions, "Move to trash", trash, "trash-link")
        self.editor.show_all()
        if editable:
            name.grab_focus()

    def after_write(self, _):
        self.feedback = "Changes saved" if self.last_write == "save" else "Moved to trash"
        self.filters[""].set_active(True)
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
        if self.clipboard.wait_for_text() != value:
            self.message.set_text("Could not copy. Try again.")
            return False
        self.copied = value
        self.expiry = GLib.timeout_add_seconds(30, self.clear_clipboard)
        self.message.set_text("Copied. Clipboard clears in 30 seconds.")
        return True

    def clear_clipboard(self):
        if self.copied is not None:
            GLib.source_remove(self.expiry)
            value, self.copied = self.copied, None
            if self.clipboard.wait_for_text() == value:
                self.clipboard.clear()
        return False


if __name__ == "__main__":
    GLib.set_application_name("Montara Pass")
    install_style()
    vault = Vault()
    Gtk.main()
    vault.clear_clipboard()
