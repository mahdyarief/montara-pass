# Desktop agent for Windows, macOS and Linux

Sign in once in a primary Chromium profile. Connect companion profiles on the same desktop to use the unlocked vault without entering the account password in each. The agent uses [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and a per-user Unix socket or a local Windows named pipe. It has no HTTP listener.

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
- `vault lock` clears local access, including paired browsers. `vault logout` also requests server sign-out while unlocked. Restart, 15 minutes of inactivity or a rejected access token require a fresh unlock. The agent does not store a refresh token or automatically unlock. A write already accepted by the API may complete during a lock.
- To pair a local browser, register the installed binary with `montara-pass install EXTENSION_ID`, unlock by CLI, then connect the signed-out extension. Use `vault approve CODE`, `vault profiles`, `vault revoke CODE` or `vault forget --yes`. Approving grants full vault access. Remote browsers cannot connect over the network.
- The user service starts at login and follows the user's systemd session lifetime. Check it with `systemctl --user status montara-pass.service`. For manual operation without systemd, keep `./montara-pass daemon` running in a separate terminal. A daemon and a tray cannot run together.
- Run the installed `montara-pass vault update` and restart with `systemctl --user restart montara-pass.service`. Run `montara-pass service remove` to disable and remove the unit. The executable and paired profile settings remain.

## Graphical install

1. Download the desktop package for your CPU and the matching Chrome extension ZIP from the same release. Check the hashes against `SHA256SUMS`. Extract any archives into separate folders. Keep the extension folder in a stable location.
2. Open `chrome://extensions`, enable developer mode and load the extracted extension folder with **Load unpacked**. Repeat in each profile. On Linux and macOS, copy the extension IDs from those pages.
3. Quit any previous agent. On Linux, run `./Montara-Pass-Setup.sh` in the extracted agent directory. The tray and installer use system Python 3, PyGObject and GTK 3. Ayatana AppIndicator is optional. A control window opens on desktops without a tray host.
4. On macOS open `Montara-Pass-Setup.app` instead. Use `darwin-arm64` for Apple Silicon or `darwin-amd64` for Intel. The menu bar item reads **MP**. These preview packages have no Apple Developer ID signature or notarization. If macOS blocks the preview, build locally from reviewed source.
5. On Windows, double-click `montara-pass-windows-amd64.exe` for x64 or `montara-pass-windows-arm64.exe` for ARM64. Choose **Install and start at sign-in** or **Install without automatic startup**. The native Windows dialog shows browsers found in standard locations. Setup registers the desktop preview ID for all four supported browsers, including browsers installed later. Use your normal user. The tray and shortcut integration use Windows PowerShell. Open **Montara Pass** from Start to relaunch the tray. The preview has no Authenticode signature. If blocked, build from reviewed source or contact your administrator.
6. On Linux or macOS, enter only trusted extension IDs separated by spaces. Setup installs `%LOCALAPPDATA%\MontaraPass\montara-pass.exe` on Windows or `~/.local/bin/montara-pass` on Linux and macOS, replaces its host allowlist, applies the startup preference and starts the tray. Windows registers the manifest under the current user’s registry keys. Linux and macOS write manifests to the default Google Chrome, Chromium, Brave and Microsoft Edge config directories. Custom user data directories need a copy in their own `NativeMessagingHosts` directory. Sandboxed browser packages may block access.

### Windows preview upgrades

The matching `montara-pass-chrome.zip` has a stable ID, `homhaaihiipdhiajfodojkenmincopfm`. The public manifest key gives the unpacked extension a consistent ID. It does not authenticate the downloaded code. Verify the release and approve only the code displayed in a trusted profile.

If your old extension ID differs, keep that profile and extension installed until you have confirmed account access. Quit the old tray agent, install the new EXE, extract the matching ZIP to a **new folder** and load it unpacked. Sign in and pair again. The installer does not transfer the old extension's local settings or install the browser extension for you. Existing custom native host IDs are replaced. To retain custom IDs, use the installed binary's `install` command with the full list of trusted IDs.

## Pair and unlock

- Configure the same API and app URLs in every profile. For a self-hosted vault, change the server before signing in. Sign in only in the primary profile.
- Open **Settings → Security → Desktop agent → Connect** in that profile. Allow native messaging. Choose **Approve profile** from the tray and enter the code displayed in the extension within two minutes.
- In a signed-out companion, choose **Desktop agent & server settings**, then **Connect**. Approve its code separately. The primary profile or the Linux headless CLI can supply a login. The agent supports one account at a time.
- Unlock the primary vault in the browser or choose **Unlock in browser** from the tray. On Mac, **Prefer Touch ID passkey** offers a platform passkey button in the tab opened by the tray. Enroll a vault-unlocking passkey with PRF support first. The browser and OS control verification and may offer other local methods. No fingerprint data goes to the agent.
- Approvals survive restart. Reconnection may take up to a minute. After restart, unlock the primary profile again. **Lock all profiles**, manual vault lock, primary disconnect, revocation, agent shutdown or 15 minutes of inactivity lock the group. Closing an idle companion browser leaves the primary connected.
- **Revoke profile** takes the code shown in that profile. **List approved profiles** includes offline codes. **Forget all profiles** clears trust before switching accounts. Revoke from the tray if a browser is lost or disconnected offline.

## Updates and removal

Tray mode checks the origin repository at launch and once a day. **Check for updates** runs the same check manually. Updates fetch public releases from `mahdyarief/montara-pass` over HTTPS without a GitHub token. The agent verifies a version-bound Ed25519 signature and the package hash before replacing its own executable. Restart it to use the new version. Preview builds accept signed previews. Update the unpacked extension manually from the matching ZIP and reload it in the browser.

To uninstall, forget all profiles, disable start at login, quit and remove the executable and `com.montara.pass.json` files in the browser manifest directories. Remove the agent's `com.montara.pass` configuration directory and disconnect or remove the extension in each profile.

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

Packaging enforces a 20,000,000-byte ceiling for each archive and binary. Local builds without a positive BUILD_VERSION skip automatic updates. For terminal-only operation, install the binary and run `montara-pass install EXTENSION_ID` then `montara-pass serve`. Enter pairing codes directly or use `list`, `lock`, `unlock`, `revoke CODE`, `forget all` or `quit`.
