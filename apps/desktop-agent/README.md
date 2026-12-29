# Desktop agent for Linux

Unlock once across approved Chromium profiles signed into the same Montara Pass account and server. The agent runs in a terminal. It uses [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and a Unix socket. It has no HTTP listener, GUI runtime or external Go dependencies.

## Setup

1. From the repository root, build the extension with `bun run build:extension`. Load `apps/extension/dist/chrome` in each profile and sign in separately. Find each extension ID on the browser's extensions page. Only allow IDs you trust.
2. From this directory run the following as your regular desktop user. Replace EXTENSION_ID with the actual ID. For multiple IDs pass them all in one command, separated by spaces.

   ```sh
   ./package.sh
   install -Dm755 dist/montara-pass ~/.local/bin/montara-pass
   ~/.local/bin/montara-pass install EXTENSION_ID
   ~/.local/bin/montara-pass serve
   ```

   The package script requires Go 1.23 or newer. It checks that both the binary and its compressed archive are under 20,000,000 bytes. If using an extracted release binary, skip the build and install that binary at the same path.

3. Open **Settings → Security → Desktop agent → Connect** in each profile. From the locked screen use **Desktop agent settings**. Allow the native messaging permission. Enter the displayed code in the agent terminal within two minutes. Approval shares the currently unlocked vault immediately. If locked, unlock in any approved profile using the usual methods.
4. Keep the terminal running. Use `list` to see active codes, `lock` to lock all, `revoke CODE` to disconnect a profile or `quit` to stop. Disconnecting an approved profile locks the group. Each new connection needs approval.

The installer writes the host manifest to the default Linux config directories for Google Chrome, Chromium, Brave and Microsoft Edge. It prints the paths. Custom user data directories need the same manifest in their own `NativeMessagingHosts` directory. Sandboxed browser packages may block access. To remove, quit and delete the printed manifest files and the installed binary.

## Trust boundary

Use only with trusted profiles and a trusted OS account. An approved profile receives the full unlocked key material, including the private key. A compromised profile could retain a copy even after revocation. The host keeps the active session in process memory and does not persist keys or approvals. The OS may still swap memory or collect dumps. The agent requires a private user-owned XDG_RUNTIME_DIR. Local processes running as that user are inside the trust boundary.

The extension checks the API and web addresses, account subject and vault public key. Passwords, login tokens and passkey assertions stay with each profile. Activity extends the shared 15-minute deadline. Passive reads do not. Restarting the agent requires reconnecting. Firefox continues to operate independently.

## Verification

Run `go test -race ./...` here. In two disposable browser profiles, confirm a pending profile stays locked, approve both, unlock one and verify autofill availability in the other. Lock either profile, check both, then repeat with terminal lock, revocation and agent termination. Test another account separately and verify the console rejects joining the first group.
