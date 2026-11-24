What this repo does: Montara Pass is an end-to-end encrypted password manager whose new MFA Authenticator feature lets users store time-based one-time password (TOTP, 6- to 8-digit rotating two-factor codes) secrets inside encrypted vault items, scan setup QR codes from cameras, images, screenshots, or browser tabs, and view live codes with bundled provider logos and masked accounts. This audit covers the MFA Authenticator implementation and connected vault paths across the Go API (`apps/api`), the web app (`apps/web-ui`), the Manifest V3 browser extension (`apps/extension`), and the shared TypeScript library (`packages/shared`). Assumed load: a hosted multi-user service with hundreds of active users at once, shared office IP addresses, and vaults with up to 2,000 items (including 50–200+ authenticator items loaded or searched at once).

**Remediation Status:** **20 / 20 Main Findings + 5 / 5 Overflow Items Remediated & Verified (`[x]`)**

### Remediation Checklist

| Status | ID | Severity | Primary Component | Summary |
| :---: | --- | --- | --- | --- |
| [x] | `#1` | Must fix | `packages/shared`, `apps/web-ui`, `apps/extension` | Gate `totp` validation in `ItemEditFormSchema.superRefine` to `type === 'authenticator'` with single required/invalid error |
| [x] | `#2` | Must fix | `apps/api` | Remove `DELETE FROM items WHERE type = 'authenticator';` from migration `000013` down SQL |
| [x] | `#3` | Must fix | `packages/shared` | Convert `BRANDS` to `Map`, index domains, add `microsoftoutlook`, and match multi-word prefixes safely |
| [x] | `#4` | Must fix | `packages/shared` | Normalize hyphenated algorithms, allow empty optional params, reject literal `+` secrets and `encoder=steam` |
| [x] | `#5` | Must fix | `packages/shared`, `apps/web-ui` | Paint `#fff` background, cap edge at `1600` px, reuse `CameraScan` scratch canvas, and guard `setInterval` with `try/catch` |
| [x] | `#6` | Must fix | `apps/web-ui` | Guard missing `navigator.mediaDevices?.getUserMedia` up front and stop tracks if `!video` |
| [x] | `#7` | Must fix | `apps/extension` | Hide `<input type="file">` picker in `TotpImageScan` when `!isFullScreen`, keeping paste + full-screen link |
| [x] | `#8` | Must fix | `apps/extension` | Guard `scanPage` against double-click, query live active tab, and fall back to `brandOf(totp.issuer)?.domain` |
| [x] | `#9` | Must fix | `apps/extension` | Skip `fetchIcon` for bundled authenticator brands, disable backfill in `inline`/`passkey`, and abort on unmount/lock |
| [x] | `#10` | Must fix | `apps/api` | Cap `maxCipherVersion = 2`, reject explicit `0` on import, block `cipher_version` downgrades and disallowed type changes |
| [x] | `#11` | Must fix | `packages/shared`, `apps/web-ui`, `apps/extension` | Replace per-row timers with shared `useSyncExternalStore` clock, cache HMAC `CryptoKey`, window search, and suspend hidden `TotpCode` |
| [x] | `#12` | Must fix | `apps/web-ui`, `apps/extension` | Gate `aria-live="polite"` to single-item detail views (`live` / `large`) only |
| [x] | `#13` | Must fix | `apps/extension` | Return `undefined` from `fetchIcon` on network/5xx/abort/permission errors and skip persisting `icon` when `undefined` |
| [x] | `#14` | Must fix | `apps/api`, `apps/web-ui` | Key `/v1` limiter by authenticated user ID, exempt `/auth/me` & `/auth/token/refresh` from guess bucket, exclude authed `/v1/*` `429`s from `IPBlock`, raise `maxListLimit` / `PAGE_SIZE` to `500` |
| [x] | `#15` | Should fix | All 4 packages | Add MFA Authenticator regression coverage across `shared`, `api`, `web-ui`, and `extension` |
| [x] | `#16` | Should fix | `apps/web-ui`, `apps/extension` | Lazy-load `@montara-pass/shared/qr-scan` (`jsQR`) via dynamic `import()` on scan actions only |
| [x] | `#17` | Should fix | `apps/api` | Add `idx_item_members_user_item` `(user_id, item_id DESC)` index, order by `m.item_id DESC`, and combine `COUNT(*) OVER()` into `List` |
| [x] | `#18` | Should fix | `packages/shared` | Trim `maskUsername` input first and slice by Unicode code points `[...name]` |
| [x] | `#19` | Should fix | `packages/shared`, `apps/web-ui`, `apps/extension` | Extract `parseScannedOtpauth`, `scannedTotpFields`, `itemTileVisual`, and `usePasteImage` into `packages/shared` |
| [x] | `#20` | Nice to have | `packages/shared`, `apps/web-ui`, `apps/extension` | Fix `itemSubtitle`, derive `PasswordField` `aria-label`, hide Setup key toggle when invalid, and extract `MaskedField` |
| [x] | `OF-1` | Overflow | `apps/api`, `apps/web-ui` | Initialize non-nil `Members` slice in `GET /v1/sharing` and guard `item.members ?? []` in `web-ui` |
| [x] | `OF-2` | Overflow | `packages/shared` | Reject ports and userinfo on `otpauth://totp` in `parseOtpauth` |
| [x] | `OF-3` | Overflow | `packages/shared` | Trim input, reject `//host`, and return normalized `parsed.href` in `linkOf` |
| [x] | `OF-4` | Overflow | `apps/web-ui` | Apply SVG countdown transition only when `remaining < period` to prevent backwards rollover sweep |
| [x] | `OF-5` | Overflow | `apps/extension` | Catch `copySecret` / `navigator.clipboard.writeText` rejections in `useVaultActions.copy` |

### Must fix

1. [x] **Hidden setup-key validation blocks saving other item types** (`packages/shared/src/api/dtos/vault/schema.ts:L91-93,L131-135`, `apps/web-ui/src/components/block/vault/form.tsx:L88-96,L192-217`, `apps/extension/src/popup/views/item-form.tsx:L87-91,L246-265`)
   - **What this is:** The shared item form schema (`ItemEditFormSchema`) that checks user input before encrypting and saving in both the web app and extension.
   - **Problem:** `ItemFormSchema.totp` validates the setup key for every item type, not just `authenticator`. If a user selects `Authenticator`, types a partial key like `JBSW`, and switches Type to `Login`, the setup-key input unmounts while keeping its invalid value, so Save fails silently with no visible error; typing only spaces on an authenticator also emits two contradictory errors on `totp`.
   - **Fix:** Leave `ItemFormSchema.totp` as `optionalString('setup key')` and validate `parseOtpauth(value.totp)` inside `ItemEditFormSchema.superRefine` only when `value.type === 'authenticator'` (checking empty first, then `else if`).
   - **If we skip it:** Users who switch item types after touching Setup key get a dead Save button and must cancel and retype the form.

2. [x] **Rolling back migration 000013 silently deletes every user's MFA authenticator items** (`apps/api/migrations/000013_add_authenticator_item_type.down.sql:L1-4`)
   - **What this is:** The rollback SQL script for the database migration that added the `authenticator` item type.
   - **Problem:** Line 1 runs `DELETE FROM items WHERE type = 'authenticator';` unconditionally before restoring the older `items_type_check` constraint. Running a rollback after users save authenticator items permanently wipes all TOTP seeds (and shared `item_members` rows) without error or warning.
   - **Fix:** Delete line 1 so PostgreSQL refuses the rollback whenever any `authenticator` row exists, while empty-database rollback tests still pass.
   - **If we skip it:** An emergency migration rollback destroys every user's saved 2FA seeds and locks them out of external accounts.

3. [x] **`brandOf` returns JavaScript's `Object` constructor for `"Constructor"` and misses domain-style or multi-word issuers** (`packages/shared/src/brands.ts:L26-64`)
   - **What this is:** `brandOf` maps an authenticator's name or QR issuer to a known provider's website and bundled logo.
   - **Problem:** `BRANDS` is a plain object literal indexed directly by lowercased input, so an item or issuer named `"Constructor"` or `"Constructor Staging"` hits `Object.prototype.constructor` and returns `[Function: Object]` instead of `null`. It also misses domain-style issuers (`gitlab.com`, `Outlook.com`, `1password.com`, `Zoho.com`) and maps `"Amazon Web Services (Prod)"` to `amazon.com` and `"Microsoft Outlook"` to `microsoft.com` instead of AWS and Outlook.
   - **Fix:** Store `BRANDS` in a `Map<string, Brand>` indexed by normalized name and domain, add `"microsoftoutlook"` plus prefix handling for `"amazonwebservices"`, and look up entries with `.get(...)`.
   - **If we skip it:** Callers checking `if (brandOf(name))` receive a function for `"Constructor*"` items, and common issuers miss their bundled logo or autofill the wrong website.

4. [x] **`parseOtpauth` rejects valid hyphenated or empty parameters and silently accepts corrupted `+` secrets and Steam URIs** (`packages/shared/src/totp.ts:L72-90`)
   - **What this is:** The parser that reads `otpauth://totp/` links and bare Base32 (A–Z, 2–7) setup keys into canonical TOTP settings.
   - **Problem:** Four real-world links break: `algorithm=SHA-256`/`SHA-1`/`SHA-512` (with hyphens) returns `null`; empty optional params like `algorithm=&digits=&period=` return `null` because `Number("")` is `0`; `?secret=JBSWY3DP+EHPK3PXP` turns `+` into a space via `URLSearchParams` and strips it, silently producing wrong codes; and Steam Guard URIs (`encoder=steam`, which use a 5-character alphanumeric format) are accepted and produce wrong 6-digit codes.
   - **Fix:** Strip hyphens when normalizing `algorithm`, treat empty `algorithm`/`digits`/`period` values as omitted defaults, reject unknown non-empty `encoder` values, and reject literal `+` in the raw `secret` query parameter before `URLSearchParams` decodes it.
   - **If we skip it:** Users scanning valid `SHA-256` or template-built QR codes are blocked, while Steam or corrupted `+` secrets save cleanly and generate codes that never work.

5. [x] **QR scanning fails on transparent-background QR codes and has no image size cap** (`packages/shared/src/qr-scan.ts:L10-30`, `apps/web-ui/src/components/block/vault/totp.tsx:L97-111,L214-217`)
   - **What this is:** `readQr` draws a QR image, screenshot, or camera frame onto a browser canvas and runs `jsQR` (a CPU pixel scanner).
   - **Problem:** A blank canvas starts transparent black (`rgba(0,0,0,0)`), and `jsQR` ignores transparency (alpha), so any black QR code on a transparent PNG or SVG background reads as solid black and always returns `null`. `readQr` also allocates a full-size canvas with no dimension limit (a 5K screenshot is ~59 MB RGBA; a crafted `16384×16384` PNG is ~1 GB) and runs synchronously on the UI thread, creating a fresh canvas every 300 ms during camera scans where `CameraScan`'s interval does not catch throws.
   - **Fix:** Fill the canvas white (`#fff`) before `drawImage`, reject non-positive dimensions, downscale oversized inputs to a max edge (e.g., `1600` px), reuse one scratch canvas across video frames, and wrap `CameraScan`'s `setInterval` callback in `try/catch`.
   - **If we skip it:** Transparent QR downloads always fail with "No QR code was found," high-DPI screenshots freeze the form, and a crafted PNG can crash the tab.

6. [x] **Web camera QR scanner hangs on a blank box when `navigator.mediaDevices` is unavailable** (`apps/web-ui/src/components/block/vault/totp.tsx:L192-229`, `apps/web-ui/deploy/nginx/default.conf.template:L12-15`)
   - **What this is:** `CameraScan`, which opens the device camera in `web-ui` to scan authenticator QR codes.
   - **Problem:** `navigator.mediaDevices?.getUserMedia(...)` evaluates to `undefined` on plain HTTP self-hosted origins (which the nginx config permits) or restricted browsers, skipping `.catch()` completely so no error toast appears and `onClose()` never runs. If `!video` at line 206, acquired camera tracks also stay active until unmount.
   - **Fix:** Check `if (!navigator.mediaDevices?.getUserMedia)` up front to toast an error and call `onCloseRef.current()`, and stop `media.getTracks()` in the `if (!video)` branch.
   - **If we skip it:** Clicking "Use camera" on HTTP or unsupported browsers leaves an empty broken video box with no explanation.

7. [x] **"Scan QR image" in the extension toolbar popup closes the popup and drops edits** (`apps/extension/src/popup/views/items.tsx:L251-262`, `apps/extension/src/popup/totp.tsx:L59-113`, `apps/extension/src/popup/layout.ts:L6-8`)
   - **What this is:** The `TotpImageScan` control shown when editing an authenticator item inside the extension.
   - **Problem:** Editing an authenticator from the toolbar popup's row menu renders `ItemForm` with `<input type="file">`. In desktop Chrome and Firefox, clicking "Scan QR image" opens a native file picker that steals focus and immediately destroys the toolbar popup before a file can be chosen.
   - **Fix:** Hide the file-picker button in `TotpImageScan` when `!isFullScreen`, keeping clipboard screenshot paste (which works in the popup) or offering a link to the full-screen tab.
   - **If we skip it:** Every attempt to pick a QR image file while editing an authenticator in the popup crashes the flow and loses unsaved changes.

8. [x] **Double-clicking "Scan QR code on this page" creates duplicate authenticators and reads stale tab state** (`apps/extension/src/popup/views/items.tsx:L97-102,L198-215,L492-499`)
   - **What this is:** The popup button that captures the active tab, decodes its QR code, fetches the site icon (up to 5 s), and saves a new authenticator item.
   - **Problem:** The button has no `disabled` or in-flight guard, so clicking twice during slow decoding or icon fetching sends two `createItem` calls with different idempotency keys and creates duplicate authenticators. It also reads mount-time `tab` state instead of querying the live tab (unlike `fill()` at line 137), and omits the `brandOf(totp.issuer)?.domain` fallback when `originOf(tab?.url)` is null (such as a local `file://` QR page).
   - **Fix:** Add an in-flight `scanning` flag that disables the QR button, query the active tab inside `scanPage` before `captureVisibleTab`, and fall back `url` to `https://${brandOf(totp.issuer).domain}` when the tab has no http(s) origin.
   - **If we skip it:** Impatient clicks create duplicate 2FA items, and quick clicks or local QR pages save items with missing website metadata.

9. [x] **Background icon backfill leaks MFA services on unrelated sites, fetches bundled brands, and outlives vault lock** (`apps/extension/src/popup/use-vault-items.ts:L62-91`, `apps/extension/src/inline/main.tsx:L244,L363,L526`, `apps/extension/src/popup/item-tile.tsx:L20-24`, `apps/extension/src/popup/views/item-form.tsx:L102-110`, `apps/extension/src/popup/views/items.tsx:L203-210`)
   - **What this is:** `addMissingIcons`, which fetches favicons for owned login, passkey, and authenticator items lacking `secret.icon` and saves them back to the API.
   - **Problem:** Focusing any website's login field mounts `inline/main.tsx`, which calls `useVaultItems` and triggers unprompted outbound DNS/TLS/HTTP requests to every web-created authenticator's provider domain while rewriting `updated_at`. `addMissingIcons`, `ItemForm`, and `scanPage` also fetch remote favicons for the 7 bundled brands (`Google`, `GitHub`, `Zoho`, `1Password`, `AWS`, `Microsoft`, `Outlook`) even though `ItemTile` ignores `secret.icon` for them, and `addMissingIcons` never cancels on unmount so locking the vault leaves it holding `keys` and sending `updateItem` calls.
   - **Fix:** Skip `fetchIcon` for authenticators when `brandOf(secret.name)?.icon` exists, disable icon backfill in `inline/main.tsx` via a `useVaultItems` option, and cancel the loop on unmount so `keys` are dropped immediately on lock.
   - **If we skip it:** Focusing a login box leaks which MFA providers the user holds over the network, bloats items with unused PNGs, and keeps writing with unlocked keys after locking.

10. [x] **API item updates allow downgrading `cipher_version`, storing unsupported versions, and re-typing `authenticator` items** (`apps/api/internal/dtos/vault.go:L47-48,L168-175,L191-204,L209-221,L265-277`, `apps/api/internal/repositories/item.go:L214-243`)
    - **What this is:** API validation and SQL updates for `type` and `cipher_version` (version `2` binds ciphertext to `item.type` via AES-GCM AAD, extra authenticated metadata).
    - **Problem:** `maxCipherVersion` is `32767`, and `Update`/`RotateKey` allow lowering `cipher_version` from `2` back to `1` (stripping type-bound AAD) or writing an unsupported version like `3` (permanently breaking decryption for every member). `Update` also lets any shared editor change an `authenticator`'s `type` to `login` or `card` even though clients only allow `login` ↔ `passkey`, hiding it from the Authenticator view; separately, `ItemImportBody.CheckItems()` accepts `cipher_version: 0` while `ItemCreateBody.Validate()` rejects `0`.
    - **Fix:** Cap `maxCipherVersion` to `2`, handle `0` consistently across create and import, reject `cipher_version` downgrades in `Update` and `RotateKey`, and reject `type` changes in `Update` unless unchanged or `login` ↔ `passkey`.
    - **If we skip it:** A shared editor or buggy client can strip v2 type binding, brick an authenticator item with an unsupported cipher version, or move it out of the Authenticator view.

11. [x] **Live TOTP codes stay expired after tab sleep or `uri` changes, and per-row timers degrade large lists** (`packages/shared/src/react/use-totp.ts:L11-45`, `packages/shared/src/totp.ts:L126-149`, `apps/web-ui/src/components/block/vault/vault.tsx:L85-101,L182-193,L389-392`, `apps/extension/src/popup/views/items.tsx:L401-420`, `apps/extension/src/popup/views/full-vault.tsx:L508-532`, `apps/extension/src/popup/app.tsx:L296-304`)
    - **What this is:** `useTotp`, which ticks every second and computes live TOTP codes via WebCrypto for every rendered authenticator row.
    - **Problem:** `useTotp` has no `visibilitychange` or `focus` listener, uses an unaligned `setInterval(..., 1000)`, and leaves `now` stuck at mount time when `uri` starts empty or invalid—so waking a tab, mounting near a 30-second boundary, or fixing a bad key flashes an expired code for up to 1 second. At our assumed load of 100–200+ authenticator items (rendered unpaginated in web-ui search, extension popup `Items`, extension `FullVault` search, and kept mounted under `display: none` while extension Settings is open), this crosses the `ponytail:` shortcut limit at `use-totp.ts:L16`: hundreds of timers trigger staggered re-renders every second, tick out of phase, and re-run Base32 decoding plus `crypto.subtle.importKey` every 30 seconds.
    - **Fix:** Replace per-hook timers with one shared wall-clock ticker via `useSyncExternalStore` aligned to whole seconds (paused while `document.hidden`, refreshed immediately on `visibilitychange`/`focus`), and cache the imported HMAC `CryptoKey` per `(secret, algorithm)`.
    - **If we skip it:** Users type expired codes after waking a tab or near period turns, and large vaults burn CPU/battery with out-of-sync countdowns.

12. [x] **Screen readers are flooded by `aria-live="polite"` on every authenticator list row** (`apps/web-ui/src/components/block/vault/totp.tsx:L59-71`, `apps/web-ui/src/components/block/vault/vault.tsx:L389-392`, `apps/extension/src/popup/totp.tsx:L36-53`, `apps/extension/src/popup/views/items.tsx:L414-417`, `apps/extension/src/popup/views/full-vault.tsx:L519-521`)
    - **What this is:** Both `TotpCode` components set `aria-live="polite"` (which tells screen readers to speak text changes automatically) on the rotating code.
    - **Problem:** Every authenticator row in the vault list mounts `TotpCode` in both the web app and extension. Every 30 seconds, 25–200+ rows update at once and queue dozens or hundreds of unlabeled codes nonstop into assistive technology.
    - **Fix:** Omit `aria-live` by default in `TotpCode` and enable `aria-live="polite"` only in the single-item detail pane (`live` prop in `web-ui`, `large` prop in `extension`).
    - **If we skip it:** Screen-reader users cannot navigate the vault whenever authenticator items are in the list.

13. [x] **Transient network errors or ungranted Firefox MV3 host permissions permanently disable icon fetching** (`apps/extension/src/lib/icon.ts:L121-133,L197-223`, `apps/extension/src/popup/use-vault-items.ts:L69-87`, `apps/extension/src/popup/views/item-form.tsx:L102-110`)
    - **What this is:** `fetchIcon`, which returns `''` both when a site has no icon and when `fetch()` throws, after which callers save `icon: ''` to mean "never ask again."
    - **Problem:** In Firefox MV3, all-sites `host_permissions` start ungranted until the user opts in; offline use or a >5 s timeout hits the same `catch`. `addMissingIcons` and `ItemForm` immediately persist `icon: ''` to the server, permanently suppressing future icon fetches because `secret.icon !== undefined` becomes true.
    - **Fix:** Return `undefined` from `fetchIcon` when every request fails with a network, abort, or permission error (returning `''` only after an HTTP response yields no icon), and skip writing `icon` when `undefined`.
    - **If we skip it:** Firefox users who open the extension before granting host permissions permanently lose site icons on web-created authenticators and logins.

14. [x] **Shared office IPs get banned for an hour during normal large-vault sync and auth traffic** (`apps/api/cmd/api/routes.go:L30-36,L51-55,L73-84,L104-122,L145,L153`, `apps/api/internal/middlewares/rate_limit.go:L19-27`, `apps/api/internal/dtos/common.go:L16-21`, `apps/web-ui/src/hooks/use-vault.ts:L219-244`)
    - **What this is:** The per-IP rate limiters (`120/min` on `/v1/*`, `30/min` on `/v1/auth/*`) and the IP auto-blocker (`20` failures in 15 minutes bans the IP for 1 hour).
    - **Problem:** Because `maxListLimit` is `100`, searching a 2,000-item vault (`useAllItems`) fires 20 `GET /v1/items` calls (19 in parallel) plus counts and folders. Six coworkers behind one office NAT IP searching vaults in the same minute exceed `120/min` (and 30+ users refreshing tokens exceed `30/min` on `/v1/auth/*`), and `failedAttempt` counts every `429 Too Many Requests` on any path—triggering a 1-hour global ban that blocks the whole office from their vault and MFA sign-in.
    - **Fix:** Move the `/v1` limiter after `Authorization` and key it by authenticated user ID (keeping a higher per-IP ceiling), exempt `/v1/auth/me` and `/v1/auth/token/refresh` from the `30/min` auth-guess bucket, and stop counting authenticated `/v1/*` `429` responses in `failedAttempt`.
    - **If we skip it:** Office teams with large vaults repeatedly lock themselves out of passwords and authenticator codes for an hour.

### Should fix

15. [x] **No automated tests cover MFA Authenticator flows across `packages/shared`, `apps/api`, `apps/web-ui`, and `apps/extension`** (`packages/shared/src/totp.check.ts:L1-105`, `packages/shared/src/vault-export.check.ts:L1-132`, `packages/shared/src/crypto/vault-security.test.ts:L188-270`, `packages/shared/src/activity.check.ts:L1-107`, `apps/api/internal/dtos/vault_test.go:L11-47`, `apps/api/cmd/api/integration_test.go:L708-945`, `apps/web-ui/src/lib/vault-security.test.ts`, `apps/extension/src/lib/security.test.ts`)
    - **What this is:** Unit, security, and integration tests guarding TOTP parsing, encryption, API storage, and UI safety.
    - **Problem:** None of the suites cover `authenticator` / `secret.totp` export/import, `decryptItem` `item:v2:authenticator` AAD binding, `ItemEditFormSchema` type-switching, 64-bit TOTP counters `>= 2**32` (`totp.ts:L130`), `useTotp`, `readQr`, API `authenticator`/`cipher_version: 2`/`GET /v1/items/counts`, web-ui `ItemDetail` default masking, or extension `scanned()` filtering and `addMissingIcons` rules.
    - **Fix:** Add targeted regression assertions for those paths in the existing test and `*.check.ts` files across all four packages.
    - **If we skip it:** Regressions in authenticator crypto binding, masking, validation, or migration `000013` ship with green CI.

16. [x] **143 KB `jsQR` decoder is eagerly bundled into every vault load in both `extension` and `web-ui`** (`apps/extension/src/popup/totp.tsx:L1,L17-29`, `apps/extension/src/popup/views/items.tsx:L34`, `apps/extension/src/popup/views/full-vault.tsx:L63`, `apps/web-ui/src/components/block/vault/totp.tsx:L2`, `apps/web-ui/src/components/block/vault/vault.tsx:L31,L34`, `packages/shared/src/qr-scan.ts:L3-5`)
    - **What this is:** `qr-scan.ts` isolates `jsQR` in its own module so screens that do not scan avoid loading it.
    - **Problem:** Both `extension/src/popup/totp.tsx` and `web-ui/.../vault/totp.tsx` statically import `qr-scan` alongside `TotpCode`, pulling `jsQR` into `apps/extension/dist/*/chunks/share-item-*.js` (143 KB) and into `/vault`'s initial bundle in `web-ui` even when the user never scans a QR code.
    - **Fix:** Replace static `qr-scan` imports with dynamic `await import('@montara-pass/shared/qr-scan')` inside `totpFromImage`, `fromImage`, and `CameraScan`.
    - **If we skip it:** Every popup open and vault load downloads and parses ~143 KB of unused QR decoding code.

17. [x] **Listing 2,000-item vaults sorts all rows and runs a second `COUNT(*)` join on every page** (`apps/api/migrations/000004_create_vault.up.sql:L68-89`, `apps/api/internal/repositories/item.go:L81-101`, `apps/api/internal/handlers/item.go:L74-82`, `apps/api/cmd/api/flag.go:L95`)
    - **What this is:** `GET /v1/items`, which returns 100 items per page ordered by `i.id DESC` plus a separate `Count` query.
    - **Problem:** `item_members` has no index on `(user_id, item_id DESC)` (only `(item_id, user_id)` and `(user_id, folder_id)`). Syncing a 2,000-item vault runs 20 full-vault joins+sorts plus 20 `Count` joins; because `useAllItems` fires pages 2–20 concurrently, one user can occupy 19 of the default 25 database connections (`DB_MAX_OPEN_CONNS = 25`), starving other users.
    - **Fix:** Add an index on `item_members (user_id, item_id DESC)` and order by `m.item_id DESC`, fold the total into `List` with `COUNT(*) OVER()`, and raise `maxListLimit` or add cursor pagination.
    - **If we skip it:** Vault syncs and `?type=authenticator` queries exhaust the database connection pool under concurrent users.

18. [x] **`maskUsername` breaks emoji characters and mishandles leading or trailing whitespace** (`packages/shared/src/username.ts:L9,L17-24`)
    - **What this is:** `maskUsername`, which partially hides usernames and authenticator accounts in lists and detail views.
    - **Problem:** `start` slices UTF-16 code units (`.slice(0, ...)`) instead of Unicode code points, splitting surrogate pairs (e.g., `"🔒@mail.com"` becomes `"\ud83d••••"`, showing a broken glyph). Untrimmed inputs like `" alice@mail.com "` also fail `!/\s/.test(value)` and hide the domain (`" a••••"`), while `"   "` returns `" ••••"`.
    - **Fix:** Trim `value` first (return `''` if empty) and slice code points with `[...name].slice(0, chars.length > 3 ? 2 : 1).join('')`.
    - **If we skip it:** Accounts containing emoji render garbled characters, and pasted accounts with surrounding spaces mask inconsistently.

19. [x] **QR filtering, scan auto-fill, paste listener, and tile brand logic are duplicated and drifting between `web-ui` and `extension`** (`apps/web-ui/src/components/block/vault/totp.tsx:L12,L74-76,L114-126`, `apps/web-ui/src/components/block/vault/form.tsx:L232-246`, `apps/web-ui/src/components/block/vault/item-tile.tsx:L27-31`, `apps/extension/src/popup/totp.tsx:L9,L12-19,L77-94`, `apps/extension/src/popup/views/item-form.tsx:L275-289`, `apps/extension/src/popup/item-tile.tsx:L20-24`)
    - **What this is:** Four authenticator UI helpers copied into both apps: the `otpauth://`-only QR filter (`scanned`), the 15-line `onScan` field autofill, the window image-paste listener, and the brand/favicon resolver in `ItemTile`.
    - **Problem:** The copies already drift: `web-ui`'s paste `useEffect` omits a dependency array (re-registering the `window` listener on every keystroke) while `extension` uses a ref, and `extension` merges "no QR" and "not an authenticator QR" into one error message while `web-ui` distinguishes them.
    - **Fix:** Move `parseScannedOtpauth` to `packages/shared/src/totp.ts`, `scannedTotpFields` and `tileGraphic` to `packages/shared/src/item.ts`, and `usePasteImage` to `packages/shared/src/react/`. (-55 lines.)
    - **If we skip it:** Security fixes to QR filtering, paste handling, or brand matching must be applied twice and will keep diverging.

### Nice to have

20. [x] **Authenticator detail labels, subtitles, and Setup key toggles have accessibility and display rough edges** (`packages/shared/src/item.ts:L25-30`, `apps/web-ui/src/components/block/form/password-field.tsx:L69`, `apps/extension/src/popup/form/fields.tsx:L152`, `apps/web-ui/src/components/block/vault/item-detail.tsx:L411-438,L498-543`, `apps/extension/src/popup/views/full-vault.tsx:L656,L841-855`)
    - **What this is:** Account subtitles, Setup key show/hide controls, and masked account rows in both apps.
    - **Problem:** `itemSubtitle` returns `'No username'` for undecryptable items and for account-less authenticators (right above a field labeled `Account`); both `PasswordField` components hardcode `aria-label="Show password"` on the Setup key input; both detail views render masked dots and a "Show setup key" button that reveals `None` when `secret.totp` is empty/invalid; and `web-ui`'s `ItemDetail` repeats the 28-line masked username/account row block twice.
    - **Fix:** Return `''` when `!item.secret` and `'No account'` for `authenticator` in `itemSubtitle`, derive `PasswordField`'s `aria-label` from `label`, hide the Setup key toggle when `parseOtpauth` is null, and extract a local `MaskedField` helper in `web-ui/item-detail.tsx`. (-25 lines.)
    - **If we skip it:** Minor copy mismatches, inaccurate screen-reader labels on Setup key inputs, and extra boilerplate in `ItemDetail`.

*(5 smaller verified findings were left out to stay within the 20-finding limit: `GET /v1/sharing` can encode `"members": null` during concurrent unsharing and throw a `TypeError` in `web-ui` at `apps/api/internal/handlers/item.go:L384-402`, `apps/api/internal/repositories/item.go:L429-473`, `apps/web-ui/src/components/block/sharing/sharing.tsx:L119`, and `apps/web-ui/src/components/block/settings/shared.tsx:L172`; `parseOtpauth` accepts a port or userinfo on `otpauth://totp` at `packages/shared/src/totp.ts:L70`; `linkOf` returns unnormalized raw URLs and turns `//host` into `https:////host` at `packages/shared/src/url.ts:L4-14`; `web-ui`'s SVG countdown ring animates backwards for 1 second on every period rollover at `apps/web-ui/src/components/block/vault/totp.tsx:L37-47`; and `apps/extension/src/popup/use-vault-items.ts:L178-185` leaves `navigator.clipboard.writeText` rejections unhandled when copying codes or secrets.)*

Verdict: Core RFC 6238 TOTP math, AES-GCM v2 AAD binding, and nginx CSP headers are sound, but fix the hidden `totp` validation lock (1), destructive migration rollback (2), `brandOf`/`parseOtpauth`/transparent-QR bugs (3–5), camera and popup QR breaks (6–8), MFA icon backfill privacy leak (9), API `cipher_version`/type guards (10), shared `useTotp` clock + `aria-live` flood (11–12), Firefox icon error caching (13), and office-IP rate-limit bans (14) before scaling.
Lean: -80 lines, -0 dependencies possible (plus ~143 KB of `jsQR` removed from initial popup/vault bundles via lazy import).
Not checked: Live PostgreSQL/Redis integration tests (`TEST_DB_DSN` and `TEST_REDIS_URL` not set); live browser runtime in Chrome, Firefox, and Safari (camera hardware, `captureVisibleTab`, OS file picker, dark-mode SVG media queries inside `<img>`, async clipboard user activation, and live nginx container); external `github.com/Authula/authula@v1.50.1` source outside the workspace; and non-MFA modules (`apps/admin-ui`, `apps/main-web`, `apps/docs`, billing, password generator, and passkey WebAuthn).
