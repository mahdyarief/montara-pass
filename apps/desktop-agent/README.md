# Montara Pass desktop for Windows, macOS and Linux

Use the vault directly without installing a browser extension. This online preview requires an existing verified account, password sign-in and a vault already initialized in the web app.

1. Install the package below, or run `montara-pass desktop` from an extracted build. Open the window again from **Open vault** in the tray, Windows Start, the Linux application menu or **~/Applications/Montara Pass.app**.
2. Open **Advanced settings** to review or change the saved server. Enter your trusted HTTPS API base URL without `/v1`. For optional browser pairing, enter the matching web app URL too. Check both addresses before entering any credentials.
3. Enter your account email, account password and vault master password. Include your current authenticator or recovery code if two-step sign-in is enabled. The desktop client decrypts your vault locally.
4. Search by name or username and filter by type or **Favorites**. Stars reflect favorites set in the web vault. Saved PNG icons are read locally without fetching site URLs. Copy a username from its row or open the details to copy a username, password or website. A green check confirms the copy for two seconds. The arrow opens an HTTP or HTTPS website in your browser. Choose **Edit** to change a login, secure note or authenticator. Use **Refresh** to sync. Login passwords can be generated and copied. Authenticator entries accept Base32 keys and TOTP URIs. Other item types are read-only in the editor. Owners can move items to trash. Restore in the web app.
5. Closing the vault window or locking it clears the active desktop session and locks paired profiles. Use **Sign out** before closing to also request server sign-out. Manual mode requires credentials after locking, 15 minutes of inactivity or token expiry. There is no offline vault or saved account or master password in the graphical app. Clipboard history managers may retain copies.

The optional extension adds browser autofill and site passkeys. The agent uses Chromium Native Messaging with a per-user Unix socket or Windows named pipe. There is no HTTP listener. The desktop window communicates over private pipes. Browser profiles never receive desktop UI commands.

## Desktop shortcuts and status

- Open **Quick search** in the tray, or press **Ctrl+Shift+Space** on Windows and Linux X11 or **Command+Shift+Space** on macOS. The shortcut opens a locked vault at sign-in and focuses search in an unlocked vault. If the shortcut is reserved, use the tray. On Wayland, bind the desktop shortcut to `~/.local/bin/montara-pass desktop` using the absolute path.
- After successful desktop sign-in, the API URL, optional app URL and email are stored in the private profile as `login.json`. They are readable by the OS user. Check the server before entering a password. **Sign out** and **Forget device** remove these defaults. **Lock** retains them.
- The tray **Status** item shows the desktop version, session state, latest list refresh while unlocked and the current update stage. Reopen it for a fresh snapshot. The vault Copy button clears its clipboard value after 30 seconds if unchanged.
- Linux x86-64 users can install the local `.deb` with `sudo apt install ./montara-pass-linux-amd64.deb`, or mark the AppImage executable and launch it. The AppImage needs system Python 3, PyGObject and GTK 3. Install `gir1.2-keybinder-3.0` for the X11 shortcut. Use `--appimage-extract-and-run` without FUSE. Both launchers install the per-user agent on first use and open it on later launches. Removing the launcher leaves the per-user install in place.

## Windows and macOS device settings

Lock the desktop vault to reach **Device settings after sign-in**. Choose a mode before entering your credentials. Your choice takes effect after successful manual sign-in.

- **Manual** is the default. Signing in this way removes a previous saved session.
- **Remember this device** with automatic unlock restores the vault when the tray starts at OS login. Enable **Start at login** in the tray for this to happen. Starting the tray manually has the same effect. Use **Unlock saved vault** when the vault has locked or the desktop was opened directly.
- **Require Windows Hello** or **Require Touch ID** verifies you at enrollment and each saved unlock. This mode never opens the vault automatically. Windows Hello can offer a PIN. Cancellation or an unavailable verifier leaves the vault locked. Sign in manually to switch modes.
- **Lock** keeps the saved session. **Sign out** removes it and requests server sign-out. Use **Forget device** on the locked screen to remove saved access locally before uninstalling. A fresh sign-in may be required after session revocation, expiry, server key changes or OS key access changes.

A random AES-GCM key protected by Windows DPAPI (current user) or the Mac login Keychain encrypts the refresh token, vault key and server binding. Montara Pass checks the selected verification policy before loading that key. This is an application check, not a hardware-bound biometric restriction on the underlying storage. Use only a private OS account. Processes with access to your OS account or Keychain may be able to recover saved data. Auto-unlock also makes an active session available to already-approved companion profiles. The Mac may request Keychain authorization, especially after updating an unsigned binary.

## Headless Linux over SSH

The Linux executable runs without a browser, display or GUI packages. Use an existing verified account with an initialized vault and password sign-in enabled. Use your normal Linux account with a private `XDG_RUNTIME_DIR` (mode 0700). Avoid shared Unix logins. **Any process under your UID can use the unlocked CLI, including automation.** Use a dedicated account and vault for automation.

From the extracted release, quit any tray or console agent, then run

```sh
./montara-pass service install
export PATH="$HOME/.local/bin:$PATH"
montara-pass vault status
montara-pass vault unlock https://api.example.org user@example.org https://pass.example.org
montara-pass vault list
montara-pass vault list example
montara-pass vault get UUID username
montara-pass vault add Example example-user https://example.org
montara-pass vault passwd UUID
montara-pass vault logout
```

Use the API base URL without `/v1`. The last URL defaults to the API URL. For pairing, both URLs must match the extension settings. Use a trusted HTTPS server. Redirects are refused. Run interactively with `ssh -t` for hidden account password, optional TOTP or backup code, master password, and new item passwords. The master password stays local. Passkey-only sign-in requires the browser.

- `list` returns one JSON object per line with ID, type and name. `get` selects one of `name`, `username`, `url`, `notes` or `password`. A terminal shows a quoted value. A pipe gets the exact value without a trailing newline. Keep that output away from logs and chat.
- `add` creates a login. `passwd` updates a login password in the vault and preserves other fields. It does not change the password on the website. `trash UUID --yes` moves an owned item to trash. Restore it in the web app.
- `vault lock` clears local access, including paired browsers. `vault logout` also requests server sign-out while unlocked. Restart, 15 minutes of inactivity or a rejected access token require a fresh unlock. The default daemon does not store a refresh token or automatically unlock. A write already accepted by the API may complete during a lock.
- To pair a local browser, register the installed binary with `montara-pass install EXTENSION_ID`, unlock by CLI, then connect the signed-out extension. Use `vault approve CODE`, `vault profiles`, `vault revoke CODE` or `vault forget --yes`. Approving grants full vault access. Remote browsers cannot connect over the network.
- The user service starts at login and follows the user's systemd session lifetime. Check it with `systemctl --user status montara-pass.service`. For manual operation without systemd, keep `./montara-pass daemon` running in a separate terminal. A daemon and a tray cannot run together.
- Run the installed `montara-pass vault update` and restart with `systemctl --user restart montara-pass.service`. Run `montara-pass service remove` to disable and remove the unit. The executable and paired profile settings remain.

### Optional Linux auto-unlock with TPM 2.0

This separate system service starts locked at boot. The first `list` or `get` signs in over HTTPS. Idle expiry after 15 minutes permits a new sign-in. A rejected access token allows one retry. Failed logins have a one-minute cooldown. The service refuses writes, browser pairing and interactive challenges. Keep the default manual service for accounts requiring interactive approval.

Use a trusted machine with systemd, TPM 2.0 and a dedicated system user. Only use a vault whose contents can be entrusted to administrators and the service user. Anyone with that authority can retrieve secrets. The service receives the decrypted credential from systemd for its lifetime, including while locked. The encrypted file is bound to both the OS installation and TPM. Keep independent recovery access before changing firmware, TPM or OS. No OTP seed is stored.

From this directory after building on Linux, install once as follows. Review the files and check that the paths and service account are unused. The helper prompts via a private terminal. It emits ciphertext only and requires both keys.

```sh
set -eo pipefail
systemd-analyze has-tpm2
sudo useradd --system --home-dir /var/lib/montara-vault --no-create-home --shell /usr/sbin/nologin montara-vault
sudo install -Dm755 dist/montara-pass /usr/local/libexec/montara-pass
sudo install -Dm755 montara-vault /usr/local/bin/montara-vault
sudo install -Dm644 montara-vault.service /etc/systemd/system/montara-vault.service
sudo /usr/local/libexec/montara-pass service seal https://api.example.org user@example.org https://pass.example.org |
  sudo install -Dm600 /dev/stdin /etc/credstore.encrypted/montara-pass
sudo systemctl daemon-reload
sudo systemctl enable --now montara-vault.service
montara-vault status
```

The helper uses existing noninteractive sudo access to the service user. It adds no sudoers grants. Run `montara-vault list [FILTER]` or `montara-vault get UUID FIELD` only with a trusted output destination. `montara-vault lock` and `montara-vault logout` pause automatic access across restarts. Logout also requests server sign-out for an active session. Use `montara-vault resume` to allow the next read. To disable, run `sudo systemctl disable --now montara-vault.service` and remove the encrypted credential. To rotate credentials, seal again to a new file, replace the encrypted file after successful encryption and restart the service.

## Graphical install

1. Download only the desktop package for your CPU. Verify its hash against `SHA256SUMS` and extract any archive.
2. Quit any previous agent. Stop the headless service if running.
3. On Linux, run `./Montara-Pass-Setup.sh` in the extracted agent directory. The tray and installer use system Python 3, PyGObject and GTK 3. Ayatana AppIndicator is optional. A control window opens on desktops without a tray host.
4. On macOS open `Montara-Pass-Setup.app` instead. Use `darwin-arm64` for Apple Silicon or `darwin-amd64` for Intel. The menu bar item reads **MP**. These preview packages have no Apple Developer ID signature or notarization. If macOS blocks the preview, build locally from reviewed source.
5. On Windows, double-click `montara-pass-windows-amd64.exe` for x64 or `montara-pass-windows-arm64.exe` for ARM64. Choose **Install and start at sign-in** or **Install without automatic startup**. The native Windows dialog shows browsers found in standard locations. Setup registers the desktop preview ID for all four supported browsers, including browsers installed later. Use your normal user. The vault window, tray and shortcut integration use Windows PowerShell and WPF. Open **Montara Pass** from Start to reopen the vault. The preview has no Authenticode signature. If blocked, build from reviewed source or contact your administrator.
6. Setup installs `%LOCALAPPDATA%\MontaraPass\montara-pass.exe` on Windows or `~/.local/bin/montara-pass` on Linux and macOS, replaces its host allowlist, applies the startup preference and opens the desktop vault. Windows registers the manifest under the current user’s registry keys. Linux and macOS write manifests to the default Google Chrome, Chromium, Brave and Microsoft Edge config directories. Custom user data directories need a copy in their own `NativeMessagingHosts` directory. Sandboxed browser packages may block access.

### Optional Chromium integration and upgrades

For autofill only, download the matching Chrome ZIP, verify it, extract to a stable directory and use **Load unpacked** in developer mode at `chrome://extensions` in each profile.

The matching `montara-pass-chrome.zip` has a stable ID, `homhaaihiipdhiajfodojkenmincopfm`. The public manifest key gives the unpacked extension a consistent ID. It does not authenticate the downloaded code. Verify the release and approve only the code displayed in a trusted profile.

If your old extension ID differs, keep that profile and extension installed until you have confirmed account access. Quit the old tray agent, install the new EXE, extract the matching ZIP to a **new folder** and load it unpacked. Sign in and pair again. The installer does not transfer the old extension's local settings or install the browser extension for you. Existing custom native host IDs are replaced. To retain custom IDs, use the installed binary's `install` command with the full list of trusted IDs.

## Optional pairing

- Configure the same API and app URLs in every profile. For a self-hosted vault, change the server before signing in. Sign in on the desktop or in one primary profile. If using the desktop, skip the primary profile step and connect signed-out companions.
- Open **Settings → Security → Desktop agent → Connect** in that profile. Allow native messaging. Choose **Approve profile** from the tray and enter the code displayed in the extension within two minutes.
- In a signed-out companion, choose **Desktop agent & server settings**, then **Connect**. Approve its code separately. The desktop, primary profile or Linux headless CLI can supply a login. The agent supports one account at a time.
- Unlock the primary vault in the browser or choose **Unlock in browser** from the tray. On Mac, **Prefer Touch ID passkey** offers a platform passkey button in the tab opened by the tray. Enroll a vault-unlocking passkey with PRF support first. The browser and OS control verification and may offer other local methods. No fingerprint data goes to the agent.
- Approvals survive restart. Reconnection may take up to a minute. After restart, unlock the desktop or primary profile again. **Lock all profiles**, manual vault lock, primary disconnect, revocation, agent shutdown or 15 minutes of inactivity lock the group. Closing an idle companion browser leaves the primary connected.
- **Revoke profile** takes the code shown in that profile. **List approved profiles** includes offline codes. **Forget all profiles** clears trust before switching accounts. Revoke from the tray if a browser is lost or disconnected offline.

## Updates and removal

Desktop releases use semantic versions starting at `v0.1.0`. The tag format is `desktop-agent-vMAJOR.MINOR.PATCH`. Older clients first install the signed compatibility release `desktop-agent-2026123004`, which contains the same desktop packages as `v0.1.0`. Later checks compare semantic versions and ignore numeric tags.

Tray mode checks the origin repository at launch and once a day. **Check for updates** runs the same check manually. Updates fetch public releases from `mahdyarief/montara-pass` over HTTPS without a GitHub token. The agent verifies a version-bound Ed25519 signature and the package hash before replacing its own executable. The tray restarts automatically after installation. On Windows, a clean vault window reopens locked. Save edits first. If sign-in is in progress, close the window when ready. On Linux and macOS, close the vault window to let the tray restart. Restarting after an update does not trigger sign-in. Terminal and headless service updates still need a manual restart. When upgrading from preview 2026123001 or earlier, restart once manually to activate this behavior. Preview builds accept signed previews. Update the unpacked extension manually from the matching ZIP and reload it in the browser.

To uninstall, forget all profiles, disable start at login, quit and remove the application launcher (Linux `$XDG_DATA_HOME/applications/com.montara.pass.desktop`, defaulting to `~/.local/share/applications`, or Mac `~/Applications/Montara Pass.app`), the executable and `com.montara.pass.json` files in the browser manifest directories. Remove the agent's `com.montara.pass` configuration directory and disconnect or remove the extension in each profile.

On Windows, quit the tray agent and open **Settings → Apps → Installed apps → Montara Pass → Uninstall**. This keeps the web vault and browser extensions. For manual cleanup of an older preview, after disabling login startup and quitting, remove the `com.montara.pass` key under each browser’s `HKCU\Software\<browser>\NativeMessagingHosts` and remove `%LOCALAPPDATA%\MontaraPass`. Browser paths are `Google\Chrome`, `Chromium`, `Microsoft\Edge` and `BraveSoftware\Brave-Browser`.

## Security boundaries

Approve only profiles you trust with the entire account. Each approved companion receives the full unlocked key material and a short-lived bearer token. A compromised client can retain copies. Revocation closes the connection and clears cooperating clients. It cannot recall an exported token or key. Sign out on the server if compromise is suspected. The primary refresh token stays in its original profile.

The extension stores a random pairing capability in profile-local storage. The agent persists its digest bound to the extension ID, server and account scope, and the passkey preference. Vault material and companion access tokens stay in memory, subject to OS swap and dumps. Other processes running as the same OS user are inside the trust boundary. Windows scopes the pipe name to the user SID and login session and checks the pipe owner. Linux requires a private XDG_RUNTIME_DIR. macOS uses a private ~/.montara-pass socket directory.

## Build and test

Build the matching ZIP contents with `MONTARA_DESKTOP_PREVIEW=1 bun run build:extension` from the repository root. In this directory, use Go 1.26.12 or newer and run

```sh
go test -race ./...
./package.sh
python3 smoke.py
# Linux with Bun workspace dependencies and OpenSSL
python3 smoke_headless.py
# Windows packaging reads the original PNGs from apps/extension/public/icons.
GOOS=windows GOARCH=amd64 ./package.sh dist/windows
GOOS=windows GOARCH=arm64 ./package.sh dist/windows
GOOS=darwin GOARCH=arm64 ./package.sh dist/arm64
GOOS=darwin GOARCH=amd64 ./package.sh dist/amd64
```

For a release, bump `Current` in `internal/version/version.go`, set a positive numeric `BUILD_VERSION` for packaging, and pass the exact semantic version including `v` to `cmd/sign`. The signature binds the checksums to the desktop tag.

Packaging enforces a 20,000,000-byte ceiling for each archive and binary. Local builds without a positive BUILD_VERSION skip automatic updates. For terminal-only operation, install the binary and run `montara-pass install EXTENSION_ID` then `montara-pass serve`. Enter pairing codes directly or use `list`, `lock`, `unlock`, `revoke CODE`, `forget all` or `quit`.
