# Security Audit Report — Montara Pass

## Audit Metadata

| Field | Value |
| --- | --- |
| **Target Repository** | `montara-pass` |
| **Audited Commit / Branch** | `c55f451` (`dev`) |
| **Audit Date** | `2026-11-22` |
| **Remediation Status** | **21 / 21 Remediated & Verified (`[x]`)** |
| **In-Scope Targets** | `apps/api`, `apps/admin-ui`, `apps/web-ui`, `apps/extension`, `packages/shared` |
| **Out-of-Scope Paths** | `apps/main-web`, `apps/docs` |
| **Methodology** | Source-first defensive security review across all five in-scope packages (including cross-boundary contract analysis and bounded local verification against Authula `v1.50.1` and Fiber `v3.5.0`), followed by independent read-only source verification, severity calibration, and deduplication of every candidate finding. |

---

## Executive Summary

This audit identified **21 unique confirmed security findings** (from 22 verified candidates, after deduplicating the shared-item unvalidated-JSON client crash found independently in `packages/shared` and `apps/web-ui`): **3 High**, **8 Medium**, **9 Low**, and **1 Informational**.

Core vault multi-tenant isolation, parameterized SQL queries, WebAuthn ceremony single-use semantics, billing webhook authentication, browser extension cross-origin iframe isolation, and strict production nginx/CSP headers were reviewed and found sound. The highest-priority gaps cluster around three architectural boundaries:

1. **Authentication & Account Lifecycle (`apps/api`)**: Unverified email-password accounts can obtain live sessions and enroll TOTP prior to email verification, and OAuth2/OIDC or magic-link flows can link into an unverified password row without clearing pre-existing credentials or sessions (`SEC-01`). Additionally, Authula's TOTP `trusted_device` feature remains enabled with a 30-day sliding TTL and survives session revocation and password resets (`SEC-04`).
2. **End-to-End Encryption Key Authenticity (`packages/shared`)**: Clients authenticate their encrypted RSA private key on unlock but accept the server-supplied `public_key` verbatim (`SEC-02`), and peer public keys fetched for sharing or key rotation lack fingerprint verification or TOFU pinning (`SEC-06`).
3. **Browser Extension Origin Enforcement & Session State (`apps/extension`, `apps/web-ui`)**: Popup autofill relies on a mount-time cached tab URL without in-page `window.origin` validation (`SEC-03`), content scripts check `window.location.origin` instead of `window.origin` on CSP-sandboxed pages (`SEC-08`), inline prompt occlusion checks can be bypassed by top-layer pointer-transparent overlays (`SEC-11`), and vault keys/auto-lock state are not synchronized cleanly across session revocation, account switches, and open tabs (`SEC-07`, `SEC-09`, `SEC-10`).

### Severity Breakdown by Primary Component

*(Findings that span multiple packages are counted once under their primary root-cause component; all affected components are listed in each finding.)*

| Primary Component | High | Medium | Low | Informational | Total |
| --- | :---: | :---: | :---: | :---: | :---: |
| `apps/api` | 1 | 1 | 3 | 0 | **5** |
| `packages/shared` | 1 | 2 | 2 | 0 | **5** |
| `apps/extension` | 1 | 4 | 1 | 0 | **6** |
| `apps/web-ui` | 0 | 1 | 1 | 1 | **3** |
| `apps/admin-ui` | 0 | 0 | 2 | 0 | **2** |
| **Total Unique Findings** | **3** | **8** | **9** | **1** | **21** |

### Priority Remediation Roadmap ("Fix First")

1. **Immediate (High — `SEC-01`, `SEC-02`, `SEC-03`)**:
   - Block unverified `email-password` sign-in and TOTP enrollment, and revoke/clear unverified password credentials and sessions on OAuth2/OIDC/magic-link verification (`SEC-01`).
   - Derive and verify the user's own RSA SPKI public key from the authenticated decrypted PKCS#8 private key on unlock (`SEC-02`).
   - Re-verify `chrome.tabs.get(tab.id)` before popup autofill and enforce `window.origin === expectedOrigin` (and `!== 'null'`) inside `fillLogin`/`fillNewPassword` (`SEC-03`, also remediates part of `SEC-08`).
2. **Short-Term (Medium — `SEC-04` through `SEC-11`)**:
   - Disable or revoke `totp_trusted_devices` on password change, session revocation, and TOTP disable (`SEC-04`).
   - Validate decrypted `ItemSecret` payloads with Zod inside `decryptItem` and add root error boundaries (`SEC-05`).
   - Bind vault key material to the active JWT `sub`, broadcast sign-out/account-switch events across tabs, clear extension vault keys on 401/sign-in, enforce wall-clock auto-lock expiry, and listen to storage changes in full-vault tabs (`SEC-07`, `SEC-09`, `SEC-10`).
   - Guard content scripts against opaque `window.origin === 'null'` documents (`SEC-08`), move WebAuthn passkey consent out of the untrusted page DOM (`SEC-11`), and add public-key fingerprint verification / TOFU pinning for sharing and rotation (`SEC-06`).
3. **Hardening (Low & Informational — `SEC-12` through `SEC-21`)**:
   - Normalize trailing slashes in `IPBlock` (`SEC-12`), tighten Turnstile `password-reset` bypass (`SEC-13`), apply per-account TOTP rate limiting to `/totp/disable` (`SEC-14`), introduce AES-GCM AAD domain separation and `cipher_version` validation (`SEC-15`), bound Argon2id KDF parameters (`SEC-16`), validate/encode URL route parameters (`SEC-17`), guard OIDC `/auth/callback` with a flow-pending cookie (`SEC-18`), clear `admin-ui` React Query cache on session transitions (`SEC-19`), restrict extension icon fetching (`SEC-20`), and scrub `?token=` from `/reset-password` URLs (`SEC-21`).

---

## Remediation Checklist

| Status | ID | Severity | Primary Component | Summary |
| :---: | --- | :---: | --- | --- |
| [x] | `SEC-01` | High | `apps/api` | Block unverified email-password sign-in & TOTP enrollment; scrub unverified squatter sessions/credentials/TOTP on magic-link & OAuth2/OIDC verification |
| [x] | `SEC-02` | High | `packages/shared` | Derive and authenticate the user's own RSA SPKI public key from the decrypted PKCS#8 private key on vault unlock and use verified local public key on key rotation |
| [x] | `SEC-03` | High | `apps/extension` | Re-verify live tab URL before popup autofill and enforce `window.origin === expectedOrigin` (and `!== 'null'`) inside `fillLogin` / `fillNewPassword` |
| [x] | `SEC-04` | Medium | `apps/api` | Strip `trust_device` from TOTP verification bodies and purge `authula.trusted_devices` on password change, session revocation, and TOTP disable |
| [x] | `SEC-05` | Medium | `packages/shared` | Validate decrypted `ItemSecret` JSON with `ItemSecretSchema`, guard UI string helpers, and wrap `web-ui` and `extension` views in React `ErrorBoundary` |
| [x] | `SEC-06` | Medium | `packages/shared` | Add deterministic SHA-256 `publicKeyFingerprint`, recipient key verification UI, and per-user TOFU peer-key pinning with key-change warnings across sharing and key rotation |
| [x] | `SEC-07` | Medium | `apps/web-ui` | Bind unlocked vault keys to JWT `sub`, broadcast lock/sign-out/account-switch events across tabs via `BroadcastChannel` + `localStorage`, and enforce write-session guards |
| [x] | `SEC-08` | Medium | `apps/extension` | Reject CSP-sandboxed opaque-origin (`window.origin === 'null'`) documents in `content.ts` and `autofill.ts` and use `window.origin` instead of `window.location.origin` |
| [x] | `SEC-09` | Medium | `apps/extension` | Lock vault and clear pending saves on 401/refresh failure and cross-account sign-in; bind stored `VaultMaterial` in `chrome.storage.session` to active JWT `sub` |
| [x] | `SEC-10` | Medium | `apps/extension` | Enforce wall-clock `expiresAt` in `loadVault()` without passive `touchVault()` keep-alive, and subscribe `popup/app.tsx` (`?view=full`) to session/local storage changes |
| [x] | `SEC-11` | Medium | `apps/extension` | Move WebAuthn passkey consent to a trusted top-level extension popup window (`passkey.html`) and harden inline frame visibility checks (`isVisible` + IOv2) |
| [x] | `SEC-12` | Low | `apps/api` | Normalize trailing slashes in `failedAttempt` so `POST /v1/passkeys/register/begin/` increments `IPBlock` failure counters |
| [x] | `SEC-13` | Low | `apps/api` | Restrict `password-reset` Turnstile bypass in `requireTurnstile` to verified callers requesting a reset for their own email address |
| [x] | `SEC-14` | Low | `apps/api` | Include `POST /v1/auth/totp/disable` in `totpVerifyUser` so it shares the 10-attempts/hour per-account `totp` rate-limit bucket |
| [x] | `SEC-15` | Low | `packages/shared` | Add AES-GCM AAD domain separation (`private-key:v2`, `folder-name:v2`, `item:v2:<type>`) and enforce `cipher_version` validation with v1 backwards compatibility |
| [x] | `SEC-16` | Low | `packages/shared` | Enforce shared Argon2id KDF salt, memory, iteration, parallelism, and combined work-factor (`<= 262144 * 10`) bounds across `deriveMasterKey`, `EnvelopeSchema`, and `apps/api` |
| [x] | `SEC-17` | Low | `apps/web-ui` | Validate `/vault` `?item=` and `?folder=` search params as canonical UUIDs and `encodeURIComponent` all dynamic API service path segments |
| [x] | `SEC-18` | Low | `apps/admin-ui` | Guard `GET /auth/callback` token exchange in `admin-ui` and `web-ui` with a short-lived callback-scoped flow-pending cookie |
| [x] | `SEC-19` | Low | `apps/admin-ui` | Clear `admin-ui` React Query cache in `requireSession()` before redirecting to `/sign-in` and at the start of `startSession()` |
| [x] | `SEC-20` | Low | `apps/extension` | Restrict automatic icon fetching to owner items with `icon === undefined` and enforce same-origin, no HTTPS downgrade, and private/loopback IP blocking in `fetchIcon` |
| [x] | `SEC-21` | Informational | `apps/web-ui` | Capture `?token=` into component state on `/reset-password` mount and immediately scrub it from the URL and browser history via `replace: true` navigation |

---

## Findings

### High

#### [x] SEC-01 — Pre-Account Takeover, Unverified TOTP Lockout, and Super-User Escalation via Email Squatting & Unverified Authula Sessions
- **Severity:** High
- **Affected Components:** `apps/api`
- **References:**
  - `apps/api/cmd/api/authula.go:69-101,299-331,696-717,825-837`
  - `apps/api/cmd/api/oidc.go:160-192`
  - `apps/api/cmd/api/flag.go:115`
  - `apps/api/internal/middlewares/authorization.go:37-77`
  - `apps/api/cmd/api/integration_test.go:369-383`
  - Authula `v1.50.1`: `plugins/oauth2/usecases/callback_usecase.go:123,219-228,279`, `plugins/totp/usecases/{enable,verify_totp}_usecase.go`, `plugins/totp/hooks.go:43-122`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Unauthenticated actor who knows an unregistered target email address (in deployments with `DISABLE_PASSWORD_LOGIN=false`, the default).
  - *Accepted input/action:* Creating an unverified email-password account via `POST /v1/auth/email-password/sign-up`, signing in via `POST /v1/auth/email-password/sign-in`, and optionally enrolling TOTP via `POST /v1/auth/totp/enable` + `POST /v1/auth/totp/verify` while `email_verified=false`.
  - *Intended control:* Email verification (`RequireEmailVerification: true`, `AutoSignIn: false`) and authenticated account gates should prevent an unverified registrant from obtaining a live session, attaching 2FA to an unowned email address, or retaining credentials/sessions after the rightful owner authenticates via Magic Link, Google OAuth2, or Admin OIDC.
  - *Affected principal/resource:* Rightful owner of the email address (account availability and full account access); if the email belongs to an Admin OIDC user, platform-wide `super_user` authority (`/v1/users`, `/v1/subscriptions`, `/v1/purchases`, `/v1/stats`, `/v1/ip-blocks`).
  - *Concrete security outcome:* (1) With zero interaction from the rightful owner, an unverified registrant can obtain a live session and enroll TOTP on the unregistered email, permanently blocking the rightful owner from completing Google OAuth2, Admin OIDC, or Magic Link sign-in (`totp.intercept`). (2) When the rightful owner later signs in via Magic Link (which flips `email_verified=true`) or verifies their email and links via Google OAuth2/Admin OIDC, Authula links to the existing user row without deleting the prior password credential or revoking pre-existing sessions—granting the registrant verified `/v1/*` access, and causing `adminGate` to promote the shared user row to `super_user` (immediately on first OIDC callback when `OIDC_REQUIRE_EMAIL_VERIFIED=false`, or once email is verified under the default `OIDC_REQUIRE_EMAIL_VERIFIED=true`).
- **Source Evidence:**
  - `authula.go:696-704` sets `RequireEmailVerification: true` and `AutoSignIn: false`, yet Authula still allows `POST /v1/auth/email-password/sign-in` to issue a session and tokens for `email_verified=false` (confirmed at `integration_test.go:374` and `authorization.go:37`).
  - `requirePassword` (`authula.go:306`) calls `m.Session(c)` (`authorization.go:65-77`, which intentionally omits `EmailVerified`), and Authula's TOTP enable/verify use cases do not check `EmailVerified`.
  - Authula `oauth2/usecases/callback_usecase.go:219-228,279` auto-links OAuth2/OIDC identities to an existing unverified user row without removing the `email` password row or active sessions (`callback_usecase.go:123` flips `EmailVerified` only on `StatePurposeLink`, not `StatePurposeLogin`). Under `OIDC_REQUIRE_EMAIL_VERIFIED=false`, `adminGate.hook` (`oidc.go:184-190`, Order 4) promotes the shared row before `totp.intercept` (Order 5).
- **Recommended Fix:**
  - In `apps/api/cmd/api/authula.go`:
    1. Add an Authula `HookAfter` (Order 4, before `totp.intercept`/session/JWT emission) on `POST:/email-password/sign-in` that rejects `!u.EmailVerified` by deleting the newly created session via `SessionService.Delete`, clearing `ContextAuthSuccess`/`ContextSessionID`/`ContextSessionToken`, returning `403`, and setting `Handled = true` (updating `integration_test.go:374` accordingly).
    2. Require `EmailVerified` inside `requirePassword` (`authula.go:306`) so unverified sessions cannot reach `/totp/enable`, `/totp/disable`, or `/email-password/request-email-change`.
    3. On `/oauth2/callback/*` and `/magic-link/*`, revoke all prior sessions (`SessionService.DeleteAllByUserID`) and delete unverified `email` password credentials and unverified TOTP records (or block auto-linking to unverified password accounts).
  - *Regression tests:* Add integration tests verifying that (a) unverified `email-password/sign-in` returns `403` with no usable session/token, (b) unverified accounts cannot enroll TOTP, and (c) verifying/linking an email via magic-link or OAuth2/OIDC invalidates any pre-existing unverified password credential and sessions and does not carry them into `super_user` promotion.

---

#### [x] SEC-02 — Unauthenticated Own `public_key` Trusted on Vault Unlock Enables Compromised-Server Plaintext Exposure
- **Severity:** High
- **Affected Components:** `packages/shared` (primary), `apps/web-ui`, `apps/extension`, `apps/api`
- **References:**
  - `packages/shared/src/crypto/vault.ts:24-25,248-260,263-270,385-395,429-451`
  - `packages/shared/src/crypto/asymmetric.ts:35-46`
  - `packages/shared/src/vault-import.ts:62-64`
  - `apps/web-ui/src/components/block/vault/share-form.tsx:117-128`
  - `apps/extension/src/popup/views/unlock.tsx:84`
  - `apps/api/internal/handlers/key.go:26-37`
  - `apps/api/internal/repositories/user_key.go:18-27`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Compromised server or actor with database write access serving `GET /v1/keys`.
  - *Accepted input/action:* Plaintext `Models.UserKeys.public_key` returned alongside `encrypted_vault_key` and `encrypted_private_key`.
  - *Intended control:* Zero-knowledge end-to-end encryption (`vault.ts:24-25`): the server stores only encrypted forms and cannot read vault secrets, including on signed/pinned clients such as the browser extension.
  - *Affected principal/resource:* Confidentiality of all newly created, bulk-imported, and key-rotated vault items (logins, passkey private keys, cards, secure notes) for any unlocking user.
  - *Concrete security outcome:* Substituting `UserKeys.public_key` with another 3072-bit RSA-OAEP SPKI allows `unlockVault` to succeed without error. Subsequent `encryptNewItem`, `importVault`, and `rotateItemKey` calls wrap each fresh `itemKey` under the substituted public key, enabling the server to unwrap `encrypted_item_key`, decrypt `encrypted_data`, and transparently re-wrap the key under the user's genuine public key before persisting.
- **Source Evidence:**
  - `materialFromVaultKey` (`vault.ts:252-259`) decrypts and authenticates `keys.encrypted_private_key` using `vaultKey`, but copies `publicKey: keys.public_key` directly from the unauthenticated server payload without verifying that it corresponds to `privateKeyRaw`.
  - `importVaultMaterial` (`vault.ts:263-270`) imports `material.publicKey` via `importPublicKey` (`asymmetric.ts:35-41`), which checks only `modulusLength >= 3072`.
  - `encryptNewItem` (`vault.ts:392`) and `importVault` (`vault-import.ts:63`) wrap new item keys with `keys.publicKey`. In addition, `rotateItemKey` (`vault.ts:429-451`) does not accept the owner's locally verified public key, causing `share-form.tsx:117-128` to re-fetch even the owner's own public key from the server during member removal.
- **Recommended Fix:**
  - Add `derivePublicKeyFromPrivateKey(pkcs8: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>` in `packages/shared/src/crypto/asymmetric.ts` (import PKCS#8 extractable as JWK, extract `{ kty, n, e }`, import as RSA-OAEP SHA-256 public key, export SPKI).
  - In `materialFromVaultKey` (`packages/shared/src/crypto/vault.ts:248-260`), derive the expected SPKI from `privateKeyRaw`, compare it byte-for-byte with `keys.public_key` (throwing on mismatch to fail closed on tampering), and store the derived SPKI in `VaultMaterial.publicKey`.
  - Update `rotateItemKey` and `apps/web-ui/src/components/block/vault/share-form.tsx:117-128` to use the owner's locally verified `keys.publicKey` for self.
  - *Regression tests:* Add a unit test in `packages/shared/src/crypto/vault.test.ts` verifying that `unlockVault` / `materialFromVaultKey` throws when `UserKeys.public_key` does not match `encrypted_private_key`, and that `rotateItemKey` uses the owner's verified local public key.

---

#### [x] SEC-03 — Cross-Origin Credential Autofill via Stale Popup Tab URL and Missing In-Page Origin Check
- **Severity:** High
- **Affected Components:** `apps/extension`
- **References:**
  - `apps/extension/src/popup/views/items.tsx:144-149,168-171,178-186`
  - `apps/extension/src/lib/autofill.ts:7-37,46-93`
  - `apps/extension/src/inline/main.tsx:147-163,249-257`
  - `apps/extension/src/entrypoints/background.ts:112-120`
  - `apps/extension/wxt.config.ts:118`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Unprivileged web origin capable of navigating the active tab (for example, via a retained `WindowProxy` from `window.open`, or a timed/`blur`-triggered redirect).
  - *Accepted input/action:* Navigating the active tab away from the matched login origin after the extension popup opens (or during inline fill dispatch) before `chrome.scripting.executeScript` runs.
  - *Intended control:* Credentials saved for `item.secret.url` must only be autofilled into documents whose origin matches `item.secret.url`.
  - *Affected principal/resource:* Plaintext username and password of the user's saved login item.
  - *Concrete security outcome:* Because `wxt.config.ts:118` grants `host_permissions: ['http://*/*', 'https://*/*']`, `executeScript` succeeds even after a cross-origin navigation, injecting the user's plaintext credentials into the new untrusted page's form inputs.
- **Source Evidence:**
  - `items.tsx:144-149` queries the active tab once on mount and caches `tab`. When the user clicks Fill, `fill()` (`items.tsx:178-186`) executes `chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillLogin, args: ... })` without re-fetching `chrome.tabs.get(tab.id)` or re-checking `matchesSite(item.secret.url, current.url)`.
  - Inside the target page, neither `fillLogin` (`autofill.ts:46-93`) nor `fillNewPassword` (`autofill.ts:7-37`) verifies `window.origin`, leaving a navigation time-of-check/time-of-use (TOCTOU) window even for `inline/main.tsx:147-163,249-257` (which does call `chrome.tabs.get` prior to injection).
- **Recommended Fix:**
  - In `apps/extension/src/popup/views/items.tsx:178-186`, re-fetch `const current = await chrome.tabs.get(tab.id)` and verify `matchesSite(item.secret.url, current.url)` immediately before calling `executeScript`.
  - Pass `expectedOrigin: string` into `fillNewPassword` and `fillLogin` (`apps/extension/src/lib/autofill.ts:7,46`) and abort immediately unless `window.origin !== 'null' && window.origin === expectedOrigin` (updating callers in `items.tsx:185`, `inline/main.tsx:162,256`, `background.ts:115`, and `inline/firefox.ts:67`).
  - *Regression tests:* Add unit tests for `fillLogin` / `fillNewPassword` confirming no input mutation when `window.origin !== expectedOrigin` or `window.origin === 'null'`, and a popup test confirming `fill()` aborts when `chrome.tabs.get` returns a non-matching origin.

---

### Medium

#### [x] SEC-04 — TOTP `trusted_device` Cookies Bypass 2FA Indefinitely (30-Day Sliding TTL) and Survive Session Revocation and Password Reset
- **Severity:** Medium
- **Affected Components:** `apps/api`
- **References:**
  - `apps/api/cmd/api/authula.go:706-716,725-728`
  - `apps/api/internal/handlers/session.go:12-13,33-68`
  - `apps/api/internal/repositories/session.go:43-58`
  - Authula `v1.50.1`: `plugins/totp/types/types.go:26-28,46-68`, `plugins/totp/usecases/verify_{totp,backup_code}_usecase.go:101-116`, `plugins/totp/hooks.go:69-71,124-150`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Actor holding a previously compromised device's `totp_trusted` cookie plus first-factor authentication after the user revokes sessions or resets their password.
  - *Accepted input/action:* Submitting `"trust_device": true` to `POST /v1/auth/totp/verify` or `POST /v1/auth/totp/verify-backup-code` to obtain a `totp_trusted` cookie backed by `authula.totp_trusted_devices`, then presenting that cookie on subsequent sign-ins.
  - *Intended control:* TOTP second-factor enforcement on sign-in, and full revocation of other devices on `DELETE /v1/sessions`, `DELETE /v1/sessions/:id` (`session.go:12-13`), and password reset (`authula.go:706-708`).
  - *Affected principal/resource:* User's TOTP second-factor protection on lost or revoked devices.
  - *Concrete security outcome:* Although no first-party client exposes "trust this device" and `apps/api` offers no endpoint to list or revoke trusted devices, Authula accepts `"trust_device": true`, bypasses `totp.intercept` for 30 days, and extends expiry by another 30 days on every sign-in (`RefreshTrustedDevice`), creating an indefinite, unrevocable 2FA bypass that persists across password resets and session revocation.
- **Source Evidence:**
  - `authula.go:725-728` initializes `totpplugin` with default `TrustedDeviceDuration = 30d`.
  - Authula `totp/hooks.go:146-147` invokes `RefreshTrustedDevice` whenever `hasTrustedDevice` matches, sliding the TTL forward on every use.
  - Neither `BeforeChangePassword` (`authula.go:712-714`) nor `SessionRepository.Delete`/`DeleteOthers` (`repositories/session.go:43-58`) deletes rows from `authula.totp_trusted_devices`.
- **Recommended Fix:**
  - In `apps/api/cmd/api/authula.go`, reject or strip `"trust_device": true` in a Fiber middleware or `HookBefore` on `POST /v1/auth/totp/verify` and `POST /v1/auth/totp/verify-backup-code`.
  - Delete all user rows from `authula.totp_trusted_devices` in `BeforeChangePassword` (`authula.go:712`), `SessionRepository.DeleteOthers` (`internal/repositories/session.go:52`), and on `/totp/disable`.
  - *Regression tests:* Add an integration test confirming `"trust_device": true` does not issue a working `totp_trusted` bypass cookie, and confirming any existing `totp_trusted_devices` rows are purged on password reset, session revocation, and TOTP disable.

---

#### [x] SEC-05 — Unvalidated Decrypted `ItemSecret` JSON Enables Cross-User Persistent Vault UI Crash (DoS)
- **Severity:** Medium
- **Affected Components:** `packages/shared` (primary), `apps/web-ui`, `apps/extension`
- **References:**
  - `packages/shared/src/crypto/vault.ts:130-132,406-410`
  - `packages/shared/src/item.ts:24-32`
  - `packages/shared/src/username.ts:17-24`
  - `packages/shared/src/password.ts:83-116,145-160`
  - `packages/shared/src/vault-export.ts:29-42`
  - `apps/api/internal/handlers/item.go:447-467`
  - `apps/web-ui/src/hooks/use-vault.ts:68,94,121,146,171,225`
  - `apps/web-ui/src/components/block/vault/vault.tsx:371,376,388`
  - `apps/web-ui/src/components/block/vault/item-tile.tsx:17`
  - `apps/web-ui/src/components/block/vault/item-detail.tsx:220,285,330`
  - `apps/web-ui/src/components/block/sharing/sharing.tsx:164,167,170`
  - `apps/web-ui/src/components/block/settings/shared.tsx:86-88`
  - `apps/web-ui/src/components/block/tools/password-health.tsx:167`
  - `apps/web-ui/src/routes/__root.tsx:17-39`, `apps/web-ui/src/main.tsx:34-40`
  - `apps/extension/src/popup/use-vault-items.ts:94,127-136`, `apps/extension/src/popup/views/items.tsx:430-443`, `apps/extension/src/popup/views/full-vault.tsx:496-507`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Another authenticated user sharing an item with the recipient (no recipient opt-in is required by `POST /v1/items/:id/members`), or an `editor` on an existing shared item.
  - *Accepted input/action:* Encrypting malformed JSON inside `item.encrypted_data` whose fields have unexpected types (e.g., object `name`, numeric `icon`, object `username`, array `password`).
  - *Intended control:* Untrusted shared-item payloads must fail safely to `secret: null` ("Unable to decrypt") so the recipient can continue using their vault and click Leave (`vault.ts:118-128`).
  - *Affected principal/resource:* Availability of the recipient's Web UI vault (`/vault`, `/sharing`, `/settings`, `/health`) and Browser Extension popup / full-vault view.
  - *Concrete security outcome:* Unhandled `TypeError` and React rendering errors unmount the entire React tree immediately on unlock before the recipient can select or leave the shared item, causing persistent client-side denial of service.
- **Source Evidence:**
  - `decryptItem` (`packages/shared/src/crypto/vault.ts:406-410`) returns `JSON.parse(utf8Decode(plaintext)) as ItemSecret` with no runtime schema check, bypassing callers' `.catch(() => null)` handlers (`use-vault.ts:68,94,121,146,171,225`; `use-vault-items.ts:94`).
  - Downstream helpers (`itemIcon`, `itemSubtitle` -> `maskUsername`, `passwordBits`, `localeCompare`, and JSX child rendering) assume string fields. Neither `apps/web-ui` nor `apps/extension` defines a React `ErrorBoundary` or router `errorComponent`.
- **Recommended Fix:**
  - Extract and export `ItemSecretSchema` from `packages/shared/src/vault-export.ts:29-42` and validate parsed JSON via `ItemSecretSchema.parse(...)` inside `decryptItem` (`packages/shared/src/crypto/vault.ts:409`) so non-conforming payloads cleanly reject into callers' `.catch(() => null)` fallback.
  - Add defensive `typeof === 'string'` guards in `itemIcon`, `maskUsername`, and `passwordBits`.
  - Add a React `ErrorBoundary` in `apps/web-ui/src/routes/(app)/route.tsx` and the extension popup root.
  - *Regression tests:* Add unit tests in `packages/shared` verifying `decryptItem` rejects non-string `name`/`icon`/`username`/`password` payloads and that helper functions safely handle unexpected types.

---

#### [x] SEC-06 — Unauthenticated Peer Public Keys in `wrapItemKeyFor` & `rotateItemKey` Permit Silent Compromised-Server E2EE MITM on Sharing/Rotation
- **Severity:** Medium
- **Affected Components:** `packages/shared` (primary), `apps/web-ui`, `apps/extension`, `apps/api`
- **References:**
  - `packages/shared/src/crypto/vault.ts:413-423,429-451`
  - `packages/shared/src/crypto/asymmetric.ts:35-41`
  - `apps/web-ui/src/components/block/vault/share-form.tsx:43-45,73-79,117-128`
  - `apps/extension/src/popup/views/share-item.tsx:59-69`
  - `apps/api/cmd/api/routes.go:213-214`
  - `apps/api/internal/handlers/key.go:94-105`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Compromised server answering `GET /v1/keys/public?email=...` (or supplying member public keys prior to `PUT /v1/items/:id/key`).
  - *Accepted input/action:* Returning an unauthenticated `Models.PublicKey.public_key` for a sharing recipient or remaining member during key rotation.
  - *Intended control:* End-to-end encrypted item sharing (`share-form.tsx:44-45`: the server passes wrapped keys along without being able to open them).
  - *Affected principal/resource:* Confidentiality of shared vault items during initial share or member-removal key rotation.
  - *Concrete security outcome:* A compromised server can substitute its own 3072-bit RSA public key during lookup, receive the wrapped `itemKey`, decrypt `encrypted_data`, and transparently re-wrap `itemKey` under the genuine recipient's public key before storing—undetectable by either sharer or recipient, even when both use the signed browser extension.
- **Source Evidence:**
  - `wrapItemKeyFor` (`vault.ts:413-423`) and `rotateItemKey` (`vault.ts:429-451`) accept server-provided public keys validated solely for `modulusLength >= 3072` (`asymmetric.ts:37`), with no fingerprint calculation, out-of-band verification UI, or trust-on-first-use (TOFU) pin store in `packages/shared`, `apps/web-ui`, or `apps/extension`.
- **Recommended Fix:**
  - Add a deterministic SHA-256 `publicKeyFingerprint(spki)` helper in `packages/shared/src/crypto/asymmetric.ts`.
  - Surface recipient key fingerprints for out-of-band verification in `share-form.tsx` and `share-item.tsx` before calling `wrapItemKeyFor`, persist TOFU pins per peer and warn on key changes across `rotateItemKey`, and always use the owner's locally verified `keys.publicKey` for self.
  - *Regression tests:* Add unit tests for `publicKeyFingerprint` stability and client tests ensuring a peer key change triggers an explicit warning before wrapping.

---

#### [x] SEC-07 — Cross-Tab Sign-Out and Account Switch Leave Vault Unlocked and Mix Keys Across Accounts
- **Severity:** Medium
- **Affected Components:** `apps/web-ui` (primary), `packages/shared`
- **References:**
  - `packages/shared/src/auth/token-storage.ts:24-42,61-80`
  - `apps/web-ui/src/lib/stores/vault.ts:19-38,70-97`
  - `apps/web-ui/src/lib/auth/email-auth.ts:16-23,143-171`
  - `apps/web-ui/src/lib/api/client-fetch.ts:51`
  - `apps/web-ui/src/components/block/vault/form.tsx:266,292`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Subsequent user on the same browser (or User B signing in after User A signs out or switches accounts in another tab).
  - *Accepted input/action:* Interacting with an already-open Tab 1 after sign-out, password reset, or a different account's sign-in in Tab 2.
  - *Intended control:* Sign-out and account switching should lock the vault, purge decrypted secrets across all tabs of the origin, and isolate each account's cryptographic keys.
  - *Affected principal/resource:* Confidentiality of User A's cached decrypted vault items and cryptographic integrity of items/folders subsequently created in User B's account.
  - *Concrete security outcome:* (1) After User A signs out in Tab 2, Tab 1 stays unlocked, keeps rendering User A's decrypted React Query cache, and resets its 15-minute auto-lock timer on any interaction. (2) If User B signs into Tab 2 (overwriting shared origin cookies), Tab 1's API requests authenticate as User B (returning `200 OK`) while encrypting new items and folders with User A's in-memory `VaultKeys`, causing cross-account key mixing and unreadable data for User B.
- **Source Evidence:**
  - Access/refresh tokens are stored in shared origin cookies (`Path=/`, `token-storage.ts:24-42`), whereas `state.keys` (`vault.ts:19-38`) and decrypted React Query caches are tab-local.
  - Neither `signOut()`, `resetPassword()`, nor `storeSignIn()` (`email-auth.ts:16-23,143-171`) broadcasts cross-tab notifications (`BroadcastChannel` / `storage` events). `restartAutoLock()` (`vault.ts:70-97`) does not check `hasStoredSession()` or the current JWT `sub`, and `client-fetch.ts:51` reads the latest cookie dynamically on each request.
- **Recommended Fix:**
  - Add a `BroadcastChannel` (with `localStorage` `storage`-event fallback) in `apps/web-ui/src/lib/stores/vault.ts` notified by `signOut()`, `resetPassword()`, and `storeSignIn()` (when JWT `sub` changes) in `apps/web-ui/src/lib/auth/email-auth.ts` so all tabs immediately lock `useVaultStore`, call `getQueryClient().clear()`, and redirect to `SIGN_IN_PATH` on sign-out.
  - Store the unlocked JWT `sub` alongside `state.keys` and verify `hasStoredSession()` and matching `sub` on `visibilitychange` and before vault/API mutations.
  - *Regression tests:* Add tests confirming that a cross-tab sign-out or `sub`-change message locks the vault store, clears the query cache, and blocks writes when cookie `sub` diverges from unlocked key `sub`.

---

#### [x] SEC-08 — Credential Autofill and Passkey Prompt into CSP-Sandboxed Opaque-Origin Documents Sharing Target URL
- **Severity:** Medium
- **Affected Components:** `apps/extension`
- **References:**
  - `apps/extension/src/entrypoints/passkey-page.content.ts:21-24` (contrast)
  - `apps/extension/src/entrypoints/content.ts:30-32,323-346,561-567,722-731`
  - `apps/extension/src/lib/autofill.ts:7-37,46-93`
  - `apps/extension/src/entrypoints/background.ts:216`
  - `apps/extension/src/popup/views/items.tsx:168-186`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Untrusted HTML document served under a target site's URL with `Content-Security-Policy: sandbox allow-scripts` (giving it an opaque `window.origin === 'null'` while retaining `window.location.origin === 'https://target.example'`).
  - *Accepted input/action:* Rendering login fields or posting `passkey:ask` messages from the sandboxed document and eliciting a user click on the offered prompt or popup Fill button.
  - *Intended control:* CSP `sandbox` (without `allow-same-origin`) isolates untrusted content from the host origin's credentials and WebAuthn authority.
  - *Affected principal/resource:* Saved login credentials and passkey assertions belonging to the host origin.
  - *Concrete security outcome:* Unlike `passkey-page.content.ts:21-24` (which explicitly checks `window.origin === 'null'`), `content.ts:32` reads `window.location.origin`, causing the extension to attach autofill prompts (`#offer`/`#auto`), pass its own `ORIGIN !== 'null'` guard on `passkey:ask` (`content.ts:723`), and inject credentials via `autofill.ts` into the sandboxed DOM. *(Calibrated to Medium because it requires the target site to serve attacker-controlled HTML under `CSP: sandbox allow-scripts` on its own login origin plus user click.)*
- **Source Evidence:**
  - `content.ts:32` defines `const ORIGIN = window.location.origin` rather than `window.origin`, so `content.ts:323-346`, `561-567`, and the `if (ORIGIN !== 'null')` guard at `723` all treat a CSP-sandboxed page as a live origin.
  - `background.ts:216`, `items.tsx:169`, and `autofill.ts:7-37,46-93` match solely on `tab.url` and never reject `window.origin === 'null'`.
- **Recommended Fix:**
  - At the top of `main()` in `apps/extension/src/entrypoints/content.ts:30`, return immediately if `window.origin === 'null'` and replace `window.location.origin` with `window.origin` on line 32.
  - Reject `window.origin === 'null'` inside `fillNewPassword` and `fillLogin` (`apps/extension/src/lib/autofill.ts:7,46`).
  - *Regression tests:* Add unit tests simulating `window.origin === 'null'` with a non-null `window.location.origin` verifying that `content.ts` exits without attaching listeners and `autofill.ts` refuses to fill.

---

#### [x] SEC-09 — Stale `VaultMaterial` Retained Across Session Revocation/Expiry and Reused Across Account Switch
- **Severity:** Medium
- **Affected Components:** `apps/extension`
- **References:**
  - `apps/extension/src/lib/api.ts:94-97,121-124,134-143,264-273`
  - `apps/extension/src/popup/app.tsx:30-48,108`
  - `apps/extension/src/lib/session.ts:22-35`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Revoked/expired Account A session or a subsequent Account B signing into the same browser profile before auto-lock expires.
  - *Accepted input/action:* Remote session revocation / token expiry (`401`) followed by Account B signing into the extension.
  - *Intended control:* Session termination and account switches must clear prior `VaultMaterial` (`vaultKey`, `privateKey`, `publicKey`) from `chrome.storage.session` so no subsequent account inherits another user's keys.
  - *Affected principal/resource:* Account A's raw base64 `vaultKey`/`privateKey` retained in `chrome.storage.session['vault']`, and confidentiality/recoverability of newly created items in Account B's vault.
  - *Concrete security outcome:* Token refresh failure or `401` calls `clearTokens()` without locking the vault; if Account B signs in before auto-lock fires, `resolveStage()` immediately unlocks using Account A's stored `VaultMaterial`, wrapping Account B's newly saved items under Account A's RSA `publicKey`.
- **Source Evidence:**
  - `apps/extension/src/lib/api.ts:95,122` call `clearTokens()` on refresh failure / `401` without calling `lockVault()` or `clearAllPending()`.
  - `saveSignIn()` (`api.ts:134-143`) calls `clearAllPending()` but omits `lockVault()`, and `resolveStage()` (`popup/app.tsx:39-40`) unlocks directly from `chrome.storage.session['vault']` without checking account identity.
- **Recommended Fix:**
  - Call `await lockVault()` and `await clearAllPending()` alongside `clearTokens()` in `apps/extension/src/lib/api.ts:95,122`.
  - Bind stored `VaultMaterial` in `apps/extension/src/lib/session.ts` to the active JWT `sub` (locking and clearing on mismatch in `loadVault()`), and call `await lockVault()` in `saveSignIn()` (`api.ts:140`) when establishing a new/different user session—preserving `confirmTotp` (`api.ts:268`), which rotates tokens for the same signed-in user and should not lock their active vault.
  - *Regression tests:* Add tests verifying that (a) refresh failure / `401` removes `vault` from session storage, (b) `saveSignIn()` for a different JWT `sub` locks any prior vault, and (c) `confirmTotp` for the same user preserves the active unlocked vault.

---

#### [x] SEC-10 — Vault Auto-Lock Bypass via Untrusted Page Keep-Alive and Unmonitored Full-Screen Vault Tabs
- **Severity:** Medium
- **Affected Components:** `apps/extension`
- **References:**
  - `apps/extension/src/lib/session.ts:22-40`
  - `apps/extension/src/inline/main.tsx:992-1005`
  - `apps/extension/src/entrypoints/content.ts:370-423`
  - `apps/extension/src/entrypoints/background.ts:152-155`
  - `apps/extension/src/popup/app.tsx:84-120,196-214`
  - `apps/extension/src/popup/views/full-vault.tsx`
  - `apps/extension/wxt.config.ts:120`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* (A) Any open untrusted web page (including background tabs) able to post `passkey:ask` or reload an `inline.html` frame; (B) local observer with access to an open full-screen vault tab (`popup.html?view=full`) after auto-lock or manual lock.
  - *Accepted input/action:* (A) Repeatedly triggering `loadVault()` via passive page messages or `chrome-extension://<id>/inline.html` iframe reloads; (B) keeping `popup.html?view=full` open across `AUTO_LOCK_ALARM` or manual toolbar lock.
  - *Intended control:* The vault must lock automatically after `AUTO_LOCK_MINUTES` (15 minutes) of user inactivity and immediately across all extension views on manual lock or sign-out.
  - *Affected principal/resource:* Unlocked `VaultMaterial`/`VaultKeys` and all decrypted vault secrets.
  - *Concrete security outcome:* (A) Any untrusted page can silently reset the auto-lock alarm indefinitely without user interaction, and `loadVault()` checks no wall-clock expiry after device sleep. (B) Open `popup.html?view=full` tabs retain `stage.keys` and decrypted items indefinitely even after `AUTO_LOCK_ALARM` fires or the user clicks "Lock vault" in the toolbar popup.
- **Source Evidence:**
  - `loadVault()` (`session.ts:28-35`) checks no `expiresAt` timestamp and unconditionally invokes `touchVault()` (`chrome.alarms.create('auto-lock', ...)`). `inline/main.tsx:992-1005` calls `loadVault()` on mount and on `chrome.storage.session.onChanged`; any page can mount an invisible `inline.html#passkey` frame via `passkey:ask` (`content.ts:370-423`, Chrome & Firefox) or directly embed `inline.html` (`wxt.config.ts:120`, Chrome).
  - Neither `popup/app.tsx` nor `full-vault.tsx` subscribes to `chrome.storage.session.onChanged` or `chrome.storage.local.onChanged`.
- **Recommended Fix:**
  - In `apps/extension/src/lib/session.ts`, persist `{ material, expiresAt: Date.now() + AUTO_LOCK_MINUTES * 60_000 }`, enforce `Date.now() < expiresAt` in `loadVault()` (calling `lockVault()` if expired), and remove `touchVault()` from `loadVault()` so only explicit user-initiated actions extend the timer.
  - In `apps/extension/src/popup/app.tsx`, subscribe to `chrome.storage.session.onChanged` (`vault`) and `chrome.storage.local.onChanged` (`tokens`) to immediately transition `stage` back to `'locked'` / `'signed-out'`.
  - *Regression tests:* Add tests verifying that (a) `loadVault()` returns `null` and locks once `expiresAt` passes without resetting expiry, and (b) removing `vault` or `tokens` in storage immediately transitions an open `popup.html?view=full` instance to locked/signed-out.

---

#### [x] SEC-11 — UI Redressing (Clickjacking) Bypass of Inline Autofill and WebAuthn Passkey Prompt Visibility Guard (`isVisible`)
- **Severity:** Medium
- **Affected Components:** `apps/extension`
- **References:**
  - `apps/extension/src/entrypoints/content.ts:53-70,179-191,258-283`
  - `apps/extension/src/inline/main.tsx:108-109,243-252,746-757`
  - `apps/extension/src/lib/passkey.ts:98-102,141-143,252-281`
  - `apps/extension/src/lib/site.ts:21-38`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Untrusted or compromised web page on a matching site/subdomain (`matchesSite` or origin accepted by a Relying Party for `rpId`).
  - *Accepted input/action:* Visually occluding the page-hosted `<div popover="manual">` (`host`) with a subsequent top-layer popover carrying `pointer-events: none`, or mutating unchecked CSS properties on light-DOM `host` (`transform`, `clip-path`, `mask-image`, `mix-blend-mode`) after `SETTLE_MS = 300ms`.
  - *Intended control:* `isVisible()` (`content.ts:265-283`) and `SETTLE_MS = 300` (`inline/main.tsx:108`) are intended to guarantee genuine user visibility and intent before filling credentials or signing a WebAuthn assertion with `USER_PRESENT | USER_VERIFIED` (`UP=1, UV=1`).
  - *Affected principal/resource:* Saved credentials for the parent/matched site and `UP=1, UV=1` WebAuthn passkey assertions for origins accepted by the Relying Party (`assertPasskey` binds `clientDataJSON.origin` to `tab.url`).
  - *Concrete security outcome:* A disguised single click can trigger credential autofill (`#offer`/`#auto`) or sign a `UV=1` WebAuthn assertion because the consent UI is rendered inside the untrusted page DOM and `isVisible()` misses pointer-transparent top-layer occluders and transform/clip/mask manipulations.
- **Source Evidence:**
  - `isVisible()` (`content.ts:265-283`) checks only `opacity`, `visibility`, `filter`, and a single center `document.elementFromPoint` check; the `pointer-events: none` top-layer occlusion limitation is explicitly noted at `content.ts:262-264`.
  - `passkey.ts:141-143` sets both `USER_PRESENT` and `USER_VERIFIED` flags upon click in the DOM-hosted `#passkey` frame.
- **Recommended Fix:**
  - Render WebAuthn `#passkey` consent in a trusted browser popup window (`chrome.windows.create({ type: 'popup', ... })`) outside the untrusted page DOM so no page can occlude, clip, or reposition it.
  - For inline autofill/save frames, add `IntersectionObserver` v2 (`trackVisibility: true, delay: 100`) in `apps/extension/src/inline/main.tsx` where supported, and inspect `transform`, `clipPath`, `maskImage`/`webkitMaskImage`, `mixBlendMode`, and bounding-rect stability in `apps/extension/src/entrypoints/content.ts:265-283`.
  - *Regression tests:* Add tests verifying that WebAuthn ceremonies open an independent extension popup window and that `isVisible()` rejects transformed, clipped, masked, or unstable `host` rectangles.

---

### Low

#### [x] SEC-12 — Trailing Slash on `POST /v1/passkeys/register/begin/` Bypasses `IPBlock` Failure Counting for Account Password Guessing
- **Severity:** Low
- **Affected Components:** `apps/api`
- **References:**
  - `apps/api/cmd/api/routes.go:35,59-83,195`
  - `apps/api/cmd/api/server.go:49-66`
  - `apps/api/internal/handlers/passkey.go:71-82`
  - `apps/api/internal/middlewares/ip_block.go:131-142`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Authenticated actor holding a stolen session or access token attempting to guess the user's account password.
  - *Accepted input/action:* Submitting `POST /v1/passkeys/register/begin/` (with a trailing slash) at up to 9 attempts per minute (below `passkeyRegisterRateLimit = 10/min`, avoiding `429` responses that also increment `IPBlock`).
  - *Intended control:* `IPBlock` (`routes.go:66-81`) should count `403` password-verification failures on `/v1/passkeys/register/begin` and block the source IP for 1 hour after 20 failures in 15 minutes.
  - *Affected principal/resource:* Account password confidentiality and passkey registration re-authentication gate.
  - *Concrete security outcome:* Because Fiber's default `StrictRouting` is `false`, `POST /v1/passkeys/register/begin/` routes to `h.Passkey.RegisterBegin` and returns `403 incorrect password`, while `c.Path()` inside `IPBlock` retains the trailing slash and fails `slices.Contains(guessPaths, c.Path())`, allowing sustained low-rate password guessing without triggering IP blocking.
- **Source Evidence:**
  - `routes.go:67` registers `v1Prefix + "/passkeys/register/begin"` in `guessPaths`, and `routes.go:78` compares raw `c.Path()` without stripping trailing slashes—unlike `routes.go:80`, which explicitly applies `strings.TrimSuffix(c.Path(), "/")` for `PUT /v1/keys`.
- **Recommended Fix:**
  - In `apps/api/cmd/api/routes.go:73-83`, compute `path := strings.TrimSuffix(c.Path(), "/")` once and use `path` for both `slices.Contains(guessPaths, path)` and the `PUT /v1/keys` check.
  - *Regression tests:* Add a route/middleware test verifying that `POST /v1/passkeys/register/begin/` (with a trailing slash) increments the `IPBlock` failure counter identically to `POST /v1/passkeys/register/begin`.

---

#### [x] SEC-13 — Cloudflare Turnstile Bypass on `POST /v1/auth/email-password/request-password-reset` for Arbitrary Target Emails
- **Severity:** Low
- **Affected Components:** `apps/api`
- **References:**
  - `apps/api/cmd/api/turnstile.go:27-30,34-52`
  - `apps/api/internal/middlewares/authorization.go:65-71`
  - `apps/api/cmd/api/routes.go:30-31,143-144,147`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Actor holding any single signed-in session (including an unverified throwaway account).
  - *Accepted input/action:* Calling `POST /v1/auth/email-password/request-password-reset` with a valid Bearer token, omitting `X-Turnstile-Token`, and specifying an arbitrary third-party address in `{"email": "..."}`.
  - *Intended control:* Cloudflare Turnstile protects password-reset email triggers against automated abuse; the authenticated bypass (`turnstile.go:35-36`) is intended solely for a signed-in user requesting a reset for their own account from Settings.
  - *Affected principal/resource:* Arbitrary third-party email recipients (unsolicited password-reset emails) and outbound email delivery quota (still bounded by `authRateLimit` at 30/min/IP and `authEmailRateLimit` at 10/min/email).
  - *Concrete security outcome:* Because `requireTurnstile` skips verification whenever `m.UserID(c) != ""` without checking `EmailVerified` or matching the request body's `email` to the caller's own email, any single session bypasses Turnstile for arbitrary target addresses.
- **Source Evidence:**
  - `turnstile.go:44-46` checks only `if action == "password-reset" && m.UserID(c) != "" { return c.Next() }`, omitting both email verification status and body-to-account email equality.
- **Recommended Fix:**
  - In `apps/api/cmd/api/turnstile.go:38-52`, allow the `password-reset` Turnstile exemption only when the authenticated caller has `EmailVerified == true` AND the trimmed, lowercased `"email"` field in `c.Body()` equals the authenticated user's own email address.
  - *Regression tests:* Add integration tests verifying that an authenticated request to `POST /v1/auth/email-password/request-password-reset` without a Turnstile token is rejected when targeting another user's email or when the caller's email is unverified, and succeeds only for the verified caller's own email.

---

#### [x] SEC-14 — No Per-Account Rate Limit on TOTP/Backup Code Verification at `POST /v1/auth/totp/disable`
- **Severity:** Low
- **Affected Components:** `apps/api`
- **References:**
  - `apps/api/cmd/api/authula.go:252-274,297-331,336-366`
  - `apps/api/cmd/api/routes.go:38-47,145`
  - `apps/api/internal/handlers/common.go:39,78-103`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Actor holding a live user session plus either the account password or a `<10m` `FreshSignIn` session on a passwordless/Google/OIDC account (or under `DISABLE_PASSWORD_LOGIN=true`) with access to rotating source IPs.
  - *Accepted input/action:* Submitting repeated `POST /v1/auth/totp/disable` requests guessing 6-digit TOTP codes or backup codes across multiple IP addresses.
  - *Intended control:* `totpRateLimit` (`routes.go:38-47`) enforces a strict 10-attempts/hour per-account bucket across all IPs on TOTP verification paths to prevent distributed brute-force attacks against 6-digit codes.
  - *Affected principal/resource:* Integrity of the user's TOTP second-factor enrollment.
  - *Concrete security outcome:* Unlike `/totp/verify*` and `/passkey/second-factor/*`, `/totp/disable` is excluded from the per-account `totp` bucket (and `RateLimitEmail` does not trigger because `/totp/disable` carries no `email` body field), leaving it protected only by per-IP limits (`30/min` and `IPBlock` 20/15m). On passwordless/Google/OIDC accounts (where `ReverifyAccount` in `common.go:78-102` requires no password within `FreshSignIn`), distributed IP guesses are not bounded per account.
- **Source Evidence:**
  - `totpVerifyUser` (`authula.go:257-260`) returns a user key only for `/totp/verify*` and `/passkey/second-factor/*`, omitting `authBasePath + "/totp/disable"`.
  - `authula.go:320-328` validates `body.Code` via `totpCodeMatches` without engaging `totpRateLimit`.
- **Recommended Fix:**
  - In `apps/api/cmd/api/authula.go:252-274` and `apps/api/cmd/api/routes.go:145`, pass `m *middlewares.Middlewares` into `totpVerifyUser` and return `m.UserID(c)` when `c.Path() == authBasePath+"/totp/disable"`, sharing the `10/hour` per-account `totp` limiter.
  - *Regression tests:* Add an integration test confirming that repeated invalid TOTP codes on `POST /v1/auth/totp/disable` across distinct client IPs trigger HTTP `429` after 10 attempts per account per hour.

---

#### [x] SEC-15 — Missing AES-GCM AAD / Domain Separation and Ignored `cipher_version` Permit Cross-Context Ciphertext Substitution & Item-Type Tampering
- **Severity:** Low
- **Affected Components:** `packages/shared` (primary), `apps/web-ui`, `apps/api`
- **References:**
  - `packages/shared/src/crypto/symmetric.ts:15-40`
  - `packages/shared/src/crypto/vault.ts:211,366-377,406-410`
  - `packages/shared/src/item.ts:42-69`
  - `apps/web-ui/src/components/block/vault/item-detail.tsx:213,218`
  - `apps/web-ui/src/components/block/vault/form.tsx:321-348`
  - `apps/api/internal/handlers/item.go:197-225`
  - `apps/api/internal/repositories/item.go:214-230`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Compromised server (or a shared-item `editor` able to supply `type` via `PUT /v1/items/:id`).
  - *Accepted input/action:* Transplanting `UserKeys.encrypted_private_key` into a `Folder.encrypted_name` field, swapping ciphertexts across `item.id`, or altering unauthenticated plaintext metadata (`item.type`, `item.cipher_version`).
  - *Intended control:* Cryptographic domain separation between private-key wrapping and folder-name encryption, and authenticated binding of `item.id`, `item.type`, and `item.cipher_version` to `item.encrypted_data`.
  - *Affected principal/resource:* Vault metadata/folder integrity (partial ASCII bytes from a PKCS#8 private key decrypt without error into a folder name) and item UI/edit integrity (changing `type` from `secure_note` to `login` bypasses `noteHidden` blur at `item-detail.tsx:218`; changing `type` from `login` to `secure_note` silently strips login credentials on the owner's next edit via `toSecret` at `form.tsx:344`).
  - *Concrete security outcome:* `seal`/`open` use AES-GCM with no `additionalData` (AAD), `vaultKey` directly encrypts both `privateKey` and folder names with no domain tag or HKDF subkey separation, and `decryptItem` never checks `item.cipher_version` or binds `item.id`/`item.type`.
- **Source Evidence:**
  - `symmetric.ts:15-40` passes `{ name: 'AES-GCM', iv: nonce }` with no `additionalData`.
  - `vault.ts:211` and `vault.ts:367` both encrypt directly under `vaultKey`.
  - `vault.ts:406-410` (`decryptItem`) ignores `item.cipher_version` and does not authenticate `item.id` or `item.type`.
- **Recommended Fix:**
  - Add optional `aad?: Uint8Array<ArrayBuffer>` (`additionalData`) to `seal`/`open` in `packages/shared/src/crypto/symmetric.ts:15-40`.
  - Reject unknown `item.cipher_version` values in `decryptItem` (`packages/shared/src/crypto/vault.ts:406-410`), introduce `cipher_version: 2` binding `item:v2:<id>:<type>` as AAD, and use HKDF-derived subkeys or domain-tagged AAD (`private-key:v1`, `folder-name:v1`) to separate private-key wrapping from folder names (retaining `v1` read compatibility during migration).
  - *Regression tests:* Add unit tests in `packages/shared/src/crypto/vault.test.ts` verifying that `decryptItem` rejects unknown `cipher_version` and modified `id`/`type` on `v2` items, and that private-key ciphertexts fail to decrypt as folder names.

---

#### [x] SEC-16 — Unbounded Argon2id KDF Parameters in `deriveMasterKey`/`unwrapVaultKey` and Excessive Upper Work Factor in `EnvelopeSchema`
- **Severity:** Low
- **Affected Components:** `packages/shared` (primary), `apps/web-ui`, `apps/api`
- **References:**
  - `packages/shared/src/crypto/kdf.ts:27-48`
  - `packages/shared/src/crypto/vault.ts:178-194`
  - `packages/shared/src/vault-export.ts:63-86`
  - `packages/shared/src/crypto/export.ts:37-54`
  - `apps/web-ui/src/components/block/settings/transfer.tsx:60,96`
  - `apps/api/internal/dtos/vault.go:25-32`
  - `apps/api/migrations/000004_create_vault.up.sql:15-17`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Compromised server serving `GET /v1/keys`, or author of a crafted encrypted export file opened by a victim.
  - *Accepted input/action:* Supplying extreme `kdf_memory_kib`, `kdf_iterations`, `kdf_parallelism`, or `kdf_salt` values in `UserKeys`, or setting `memory_kib: 1048576` (1 GiB) × `iterations: 100` (533× default work, with unbounded `kdf.salt` length) in an `ExportEnvelope`.
  - *Intended control:* Client-side Argon2id DoS protection (`vault-export.ts:69-70`: parameters are intended to be bounded so untrusted inputs cannot stall or OOM the browser).
  - *Affected principal/resource:* Availability of the victim's browser tab or extension popup (main-thread freeze or WASM linear-memory OOM crash).
  - *Concrete security outcome:* `deriveMasterKey` and `unwrapVaultKey` forward parameters directly to `hash-wasm`'s `argon2id` without min/max checks (and the API accepts up to `4 GiB × 100` in `dtos/vault.go:27-29` with no upper database check), while `EnvelopeSchema` bounds `memory_kib` and `iterations` independently up to 100 GiB-passes, allowing untrusted key/export payloads to stall or crash the client before authentication runs.
- **Source Evidence:**
  - `kdf.ts:27-48` and `vault.ts:178-194` validate no minimum, maximum, or combined work-factor limits on `params` or `salt`.
  - `vault-export.ts:75-84` caps `memory_kib` at `1024 * 1024` and `iterations` at `100` separately and places no upper length limit on `kdf.salt`.
- **Recommended Fix:**
  - Enforce shared KDF parameter bounds directly inside `deriveMasterKey` (`packages/shared/src/crypto/kdf.ts:27-48`)—for example, `salt.length` in `[16, 64]`, `memoryKiB` in `[19456, 262144]`, `iterations` in `[2, 20]`, `parallelism` in `[1, 16]`, and a combined work-factor cap (`memoryKiB * iterations <= 262144 * 10`).
  - Align `EnvelopeSchema` (`packages/shared/src/vault-export.ts:75-86`, adding a max `salt` length) and server-side validation in `apps/api/internal/dtos/vault.go:25-32` to the same bounds.
  - *Regression tests:* Add unit tests in `packages/shared` verifying that `deriveMasterKey` and `parseEnvelope` reject out-of-range memory, iterations, parallelism, salt length, and excessive combined `memoryKiB * iterations` work factors.

---

#### [x] SEC-17 — Client-Side API Path Traversal via Unencoded `?item=` Query Parameter on `/vault`
- **Severity:** Low
- **Affected Components:** `apps/web-ui`
- **References:**
  - `apps/web-ui/src/routes/(app)/vault/index.tsx:16-21`
  - `apps/web-ui/src/hooks/use-pagination-query.ts:7-9`
  - `apps/web-ui/src/components/block/vault/vault.tsx:52,104-107`
  - `apps/web-ui/src/hooks/use-vault.ts:132-154`
  - `apps/web-ui/src/lib/api/services/item.ts:24,32-50`
  - `apps/web-ui/src/lib/api/services/folder.ts:17-18`
  - `apps/web-ui/src/lib/api/services/passkey.ts:27`
  - `apps/web-ui/src/lib/api/services/session.ts:12`
  - `apps/web-ui/src/lib/api/client-fetch.ts:47,53-67,91-98`
  - `apps/api/cmd/api/routes.go:159-250`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Unauthenticated external actor crafting a `/vault?item=...` link visited by a signed-in, unlocked user.
  - *Accepted input/action:* Supplying dot-segment sequences and query strings in `?item=` (e.g., `../...`).
  - *Intended control:* `services.items.get(id)` should strictly target `GET /v1/items/:id` for a valid item UUID.
  - *Affected principal/resource:* Authenticated API `GET` endpoints under the user's session (bounded to read-only `GET` routes and blind responses discarded on decryption failure, though `GET /v1/billing/portal` triggers upstream Lemon Squeezy calls, `GET /v1/keys/public` consumes rate-limit budget, and non-item responses lacking `updated_at` throw `RangeError` in `item-detail.tsx:253`).
  - *Concrete security outcome:* Unvalidated `search.item` is concatenated raw into `${path}/${id}` without `encodeURIComponent`, so `fetch()` normalizes dot-segments and issues an authenticated (`Authorization: Bearer` + `credentials: 'include'`) `GET` request to an arbitrary API path with attacker-controlled query parameters.
- **Source Evidence:**
  - `routes/(app)/vault/index.tsx:20` extracts `searchText(search.item)` without UUID validation and passes it through `vault.tsx:107` -> `useItem(selectedId)` -> `item.ts:24` (`` `${path}/${id}` ``) -> `client-fetch.ts:47`.
  - Sibling service modules (`folder.ts:17-18`, `passkey.ts:27`, `session.ts:12`) similarly interpolate path parameters without `encodeURIComponent`.
- **Recommended Fix:**
  - Validate `item` (and `folder`) against a strict UUID regex in `apps/web-ui/src/routes/(app)/vault/index.tsx:16-21`, dropping invalid values.
  - Wrap all dynamic path segments with `encodeURIComponent(...)` in `apps/web-ui/src/lib/api/services/item.ts` (and `folder.ts`, `passkey.ts`, `session.ts`).
  - *Regression tests:* Add unit tests verifying that non-UUID `?item=` / `?folder=` search values are stripped by route `validateSearch` and that service URL builders percent-encode `/`, `?`, `#`, and `..` segments.

---

#### [x] SEC-18 — Cross-Site Logout CSRF & Silent Admin Session Activation via Unverified `GET /auth/callback` Token Exchange
- **Severity:** Low
- **Affected Components:** `apps/admin-ui` (primary), `apps/web-ui`, `apps/api`
- **References:**
  - `apps/admin-ui/src/routes/auth/callback/index.tsx:30-40`
  - `apps/admin-ui/src/lib/auth/redirect-auth.ts:20-33,40-48`
  - `apps/admin-ui/src/lib/auth/email-auth.ts:89-114`
  - `apps/admin-ui/src/lib/api/client-fetch.ts:23-30`
  - `apps/web-ui/src/routes/auth/callback/index.tsx:31-39`
  - `apps/api/cmd/api/authula.go:70-73,530-544,606-611`
  - `apps/api/internal/middlewares/cross_origin.go:17-25,49-59`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Unauthenticated third-party website visited by a logged-in Montara Pass user.
  - *Accepted input/action:* Triggering a top-level `GET` navigation to `<admin-origin>/auth/callback` with no query parameters.
  - *Intended control:* API `CrossOrigin` CSRF protection (`cross_origin.go:49-59`) and safe-`GET` semantics should prevent third-party sites from revoking sessions or minting client tokens via the API's `HttpOnly` `SameSite=Lax` `montara_pass_session` cookie.
  - *Affected principal/resource:* (1) Active server-side `web-ui` sessions of regular users in a same-site deployment (the topology required by `SameSite: "lax"` at `authula.go:611`); (2) `super_user` admin session isolation.
  - *Concrete security outcome:* `routes/auth/callback/index.tsx` unconditionally runs `completeOidcSignIn()` -> credentialed `POST /v1/auth/token` from `admin-ui`'s trusted origin (allowlisted in `CrossOrigin`). For regular `web-ui` users, `isSuperUser()` returns `false` and the `finally` block calls `signOut()` -> `POST /v1/auth/sign-out`, revoking the user's live server-side `web-ui` session (Logout CSRF). For a `super_user`, it silently activates an `admin-ui` session and mints JS-readable admin token cookies without user-initiated admin sign-in. *(Note: `apps/web-ui/src/routes/auth/callback/index.tsx:31-39` performs the analogous unverified `POST /v1/auth/token` exchange for silent session re-activation, without the non-super-user `signOut`.)*
- **Source Evidence:**
  - `apps/admin-ui/src/routes/auth/callback/index.tsx:31-39` calls `completeOidcSignIn()` in `beforeLoad` whenever `error` and `totp` are absent, without verifying that `startOidcSignIn()` initiated an OIDC flow.
  - `apps/admin-ui/src/lib/auth/email-auth.ts:89-103` calls `signOut()` in `finally` whenever `isSuperUser()` is `false`.
- **Recommended Fix:**
  - In `apps/admin-ui/src/lib/auth/redirect-auth.ts`, set a short-lived first-party flow-pending cookie (`adminOidcPending=1; Path=/auth/callback; Max-Age=600; SameSite=Lax`, plus `; Secure` on HTTPS—using a cookie rather than `sessionStorage` so it survives `COOP: same-origin` across the IdP redirect) inside `startOidcSignIn()`, and require and immediately clear (`Max-Age=0`) it in `completeOidcSignIn()` before calling `services.auth.token()`.
  - Apply the same flow-pending cookie guard to `apps/web-ui/src/lib/auth/redirect-auth.ts`.
  - *Regression tests:* Add tests verifying that loading `/auth/callback` without the flow-pending cookie fails closed before issuing `POST /v1/auth/token` or `POST /v1/auth/sign-out`.

---

#### [x] SEC-19 — Incomplete React Query Cache Isolation on Session Expiry / Multi-Tab Sign-Out Allows Cross-Admin Stale Cache Disclosure
- **Severity:** Low
- **Affected Components:** `apps/admin-ui`
- **References:**
  - `apps/admin-ui/src/routes/(app)/route.tsx:10-23`
  - `apps/admin-ui/src/lib/auth/handler.ts:11-15`
  - `apps/admin-ui/src/lib/auth/email-auth.ts:89-103`
  - `apps/admin-ui/src/routes/sign-in/index.tsx:90-92,188-189`
  - `apps/admin-ui/src/components/block/auth/totp-form.tsx:42-43,60-61`
  - `packages/shared/src/react/query-client.ts:8-14`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Subsequent super-user signing into an already-open `admin-ui` tab on a shared browser/workstation after a prior super-user signed out in another tab or their cookies expired.
  - *Accepted input/action:* Triggering SPA navigation in the stale tab (redirecting to `/sign-in`) and then completing sign-in as a second super-user via password, TOTP, or passkey.
  - *Intended control:* Per-session React Query cache isolation across sign-out and session transitions (already performed in `useSignOut` and on non-super-user rejection at `routes/(app)/route.tsx:20`).
  - *Affected principal/resource:* Previous super-user's cached personal and security metadata (`profile` email/name/TOTP/password flags, `sessions` devices/IPs, `passkeys` metadata, and `activity` log IPs/User-Agents).
  - *Concrete security outcome:* `requireSession()` redirects to `/sign-in` without clearing `queryClient`, and `startSession()` never calls `getQueryClient().clear()` (unlike `web-ui`'s `storeSignIn()`). Consequently, Admin B is served Admin A's cached queries (`staleTime: 60s`, `SUPER_USER_QUERY_KEY` `staleTime: Infinity`) immediately after SPA sign-in.
- **Source Evidence:**
  - `apps/admin-ui/src/routes/(app)/route.tsx:11` calls `requireSession()` (`handler.ts:11-15`), which throws `redirect({ to: SIGN_IN_PATH })` without invoking `queryClient.clear()`.
  - `startSession()` (`email-auth.ts:89-103`) and sign-in/TOTP completion handlers (`sign-in/index.tsx:92,189`, `totp-form.tsx:43,61`) do not clear `queryClient`.
- **Recommended Fix:**
  - Call `queryClient.clear()` in `apps/admin-ui/src/routes/(app)/route.tsx:11` (or pass `queryClient` into `requireSession` in `apps/admin-ui/src/lib/auth/handler.ts:11-15`) before throwing `redirect`.
  - Call `getQueryClient().clear()` at the beginning of `startSession()` in `apps/admin-ui/src/lib/auth/email-auth.ts:89-93`.
  - *Regression tests:* Add tests confirming that missing-session route redirects and `startSession()` both clear all cached React Query entries before navigating to `/sign-in` or `/dashboard`.

---

#### [x] SEC-20 — Cross-Origin / Loopback-Bypass Icon Fetching on Shared Item Edits and Untrusted Page `<link rel="icon">`
- **Severity:** Low
- **Affected Components:** `apps/extension`
- **References:**
  - `apps/extension/src/popup/use-vault-items.ts:58-68`
  - `apps/extension/src/popup/views/item-form.tsx:89-96`
  - `apps/extension/src/lib/icon.ts:14-22,50-63,71-91`
  - `apps/extension/src/inline/main.tsx:350-356,776`
  - `apps/extension/src/popup/views/add-item.tsx:46,52`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* (1) Malicious user sharing an item (`role: 'editor'`) with an attacker-chosen `secret.url` and empty/missing `icon`; (2) untrusted HTTPS web page specifying `<link rel="icon" href="http://127.0.0.1:...">` or an arbitrary cross-origin/LAN HTTP URL.
  - *Accepted input/action:* Recipient saving an edit to the shared item in `item-form.tsx`, or saving a login/passkey from a page advertising a cross-origin/loopback icon link.
  - *Intended control:* `use-vault-items.ts:59-65` explicitly prohibits automatic icon fetching for shared items (`item.role !== 'owner'`), and browser Mixed Content / Private Network Access rules restrict public HTTPS origins from probing local HTTP services.
  - *Affected principal/resource:* Recipient IP/activity privacy relative to the sharer, and unauthenticated (`credentials: 'omit'`) extension-privileged `GET` requests to loopback/LAN HTTP endpoints (plus storing any fetched `>1px` internal image back into a shared item's `secret.icon`).
  - *Concrete security outcome:* (1) `item-form.tsx:95` checks `!secret.icon` without verifying `(!item || item.role === 'owner')`, bypassing `use-vault-items.ts`'s shared-item guard when `icon` is `undefined` or `''`. (2) `icon.ts:58-59,78-81` fetches `hint` (`tab.favIconUrl`) and any `http*` `<link rel="icon">` URL using `<all_urls>` `host_permissions` with no same-origin, HTTPS-downgrade, or loopback/private-IP restrictions. Chaining both lets a sharer capture an internal image into a shared item's `secret.icon` when the recipient saves an edit.
- **Source Evidence:**
  - `apps/extension/src/popup/views/item-form.tsx:95` runs `fetchIcon` when `(parsed.type === 'login' || parsed.type === 'passkey') && !secret.icon`, ignoring `item.role` and treating empty string `''` as missing.
  - `apps/extension/src/lib/icon.ts:58-59,78-81` accepts any `http:`/`https:` `hint` or `<link rel="icon">` URL without checking origin equality, scheme downgrade, or loopback/private IP addresses.
- **Recommended Fix:**
  - In `apps/extension/src/popup/views/item-form.tsx:95`, guard automatic icon fetching with `(!item || item.role === 'owner') && secret.icon === undefined` (never auto-fetching on non-owner edits unless the user explicitly changed `url`).
  - In `apps/extension/src/lib/icon.ts:58-59,78-80`, restrict `hint` and `<link rel="icon">` URLs to the same origin (disallowing HTTPS-to-HTTP downgrade) and reject loopback/private-IP host targets whenever the item's `origin` is not loopback.
  - *Regression tests:* Add unit tests for `fetchIcon` and `item-form.tsx` confirming that non-owner shared-item edits do not fetch remote icons and that cross-origin, HTTPS-to-HTTP, and loopback/private-IP icon URLs from public origins are rejected.

---

### Informational

#### [x] SEC-21 — Password Reset Token Retained in URL Bar and Browser History
- **Severity:** Informational
- **Affected Components:** `apps/web-ui`
- **References:**
  - `apps/web-ui/src/routes/reset-password/index.tsx:9-10`
  - `apps/web-ui/src/components/block/auth/reset-password-form.tsx:17,30`
  - `apps/web-ui/deploy/nginx/security-headers.conf:13`
  - `apps/api/cmd/api/authula.go:705`
- **Trust Boundary & Impact:**
  - *Lower-trust principal:* Local user or synced browser-history observer with access to the browser's URL bar or history before the reset token is consumed or expires (1-hour TTL).
  - *Accepted input/action:* Navigating to `/reset-password?token=<secret>` via the API's password-reset redirect.
  - *Intended control:* Minimize persistence of bearer password-reset tokens in browser UI and history after route load.
  - *Affected principal/resource:* Account password reset capability (does not grant vault master-password access). External leakage is already mitigated by `Referrer-Policy: no-referrer` (`security-headers.conf:13`) and the absence of third-party assets on `/reset-password`, and the initial URL query parameter is produced by the API redirect.
  - *Concrete security outcome:* `ResetPasswordForm` leaves `?token=<secret>` visible in the address bar and active history entry for the lifetime of the page and after submission.
- **Source Evidence:**
  - `apps/web-ui/src/components/block/auth/reset-password-form.tsx:17,30` reads `token` directly from `useSearch` without copying it into component state and replacing the URL.
- **Recommended Fix:**
  - In `apps/web-ui/src/components/block/auth/reset-password-form.tsx`, capture the token via `useState(() => searchToken)` on mount and immediately scrub `?token=` using `navigate({ search: {}, replace: true })` inside a `useEffect`.
  - *Regression tests:* Add a component test verifying that mounting `ResetPasswordForm` strips `?token=` from the URL via replace navigation while preserving the token in state for form submission.

---

## Coverage & Audited Clean Surfaces

The following areas were reviewed across the five in-scope packages and found to enforce their intended security controls without reportable vulnerabilities:

### `apps/api`
- **Proxy & IP handling (`cmd/api/server.go`)**: Fiber v3.5.0 `TrustProxy` with `ProxyHeader: X-Forwarded-For` and `EnableIPValidation: true` walks `X-Forwarded-For` right-to-left over configured trusted proxies, ignoring spoofed leftmost headers.
- **Authula route normalization & unmapped TOTP routes (`cmd/api/authula.go`, `cmd/api/routes.go`)**: Authula's Chi router returns `404` on trailing-slash, double-slash, and case variants under `/v1/auth/*` (preventing path-variant bypasses of `DISABLE_PASSWORD_LOGIN`, `requirePassword`, `requireTurnstile`, and `totpVerifyUser`), and unmapped TOTP endpoints (`GET /v1/auth/totp/get-uri`, `POST /v1/auth/totp/generate-backup-codes`) return `401`.
- **Session revocation, OIDC gating, & Extension OAuth (`middlewares/authorization.go`, `cmd/api/{oidc,extension_signin}.go`, `repositories/session.go`)**: Bearer auth verifies both JWT signature and live session state; session deletion queries scope by `user_id`; `discoverOIDC` validates issuer equality and `oidcGate` fails closed (deleting newly auto-provisioned accounts on refusal); `extensionRedirects` allowlists extension IDs, strips session/TOTP cookies, and returns tokens in URL fragments with `Cache-Control: no-store`.
- **WebAuthn / Passkeys (`cmd/api/passkey.go`, `internal/{handlers,lib/passkey,repositories}/passkey.go`)**: Single-use ceremonies (`GETDEL`/mutex `Take`), `VerificationRequired`, `CloneWarning`, strict `userHandle` and second-factor user binding, and `pg_advisory_xact_lock`-serialized passkey count caps.
- **Vault multi-tenant isolation, sharing, & billing (`internal/{handlers,repositories}/{item,folder,user_key,activity,billing}.go`, `migrations/000004`)**: Strict `uid`/`item_members` scoping, composite `(folder_id, user_id)` foreign keys, atomic role/revision checks, `FOR UPDATE` serialization on `AddMember`/`RotateKey`, `activityVisible` history filtering, HMAC-SHA256 Lemon Squeezy webhook verification with monotonic timestamps, server-to-server BorderPay verification with replay checks, and proxy-gated `CountryHeader`.
- **SQL, CSRF, idempotency, headers, & container hardening (`middlewares/{cross_origin,idempotency,store,catch_error}.go`, `deploy/Dockerfile`)**: Parameterized SQL with whitelisted `ORDER BY` and escaped `ILIKE`, `CrossOrigin` blocking cross-site and sibling-subdomain requests, request-hashed Redis idempotency locks, strict API CSP/HSTS, `DEBUG=true` blocked in production, and distroless `nonroot` Go build (`CGO_ENABLED=0`, `-trimpath`).

### `packages/shared`
- **Cryptographic primitives & encoding (`src/crypto/{encoding,asymmetric,symmetric}.ts`, `src/password.ts`)**: Iterative base64 encoding, WebCrypto CSPRNG, 3072-bit RSA-OAEP SHA-256 (`e = 65537`) with non-extractable imported keys, fresh 12-byte IVs per AES-GCM `seal()`, and unbiased rejection-sampling password generation.
- **Passkey PRF & import/export safety (`src/auth/passkey.ts`, `src/vault-export.ts`, `src/vault-import.ts`, `src/url.ts`)**: `clientExtensionResults: {}` strips PRF output before transport; HKDF derivation over 256-bit PRF IKM is RFC 5869-sound; Zod v4 `parseExport` strips unknown fields and drops `__proto__` keys with linear-time base64 regexes; `vault-import` uses fresh per-item keys, byte caps, and UUID idempotency keys; `linkOf` restricts links to `http:`/`https:`.

### `apps/web-ui`
- **XSS, Markdown/Milkdown, & redirect safety (`routes/auth/callback`, `components/block/vault/`, `hooks/use-markdown-editor.ts`)**: No `dangerouslySetInnerHTML`, `eval`, or `postMessage`; `/auth/callback` redirects strictly to hardcoded `/vault` and maps `?error=` through a static allowlist; `itemIcon` restricts icons to `data:image/png;base64,`; Milkdown disables remote image loading, sanitizes link schemes, renders raw HTML as text, and parses tables with inert `DOMParser`.
- **Vault flows & production nginx/CSP (`lib/stores/vault.ts`, `deploy/Dockerfile`, `deploy/nginx/security-headers.conf`)**: Race-safe `startUnlock()`, master-password re-verification before export/import, Blob URL revocation, non-root `nginxinc/nginx-unprivileged` image, and strict CSP (`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`), `COEP`/`COOP`/`CORP`, `Referrer-Policy: no-referrer`, and `nosniff` across all nginx locations.

### `apps/admin-ui`
- **Authorization, XSS, & privileged admin operations (`routes/(app)/`, `components/`, `deploy/`)**: All admin routes check `requireSession()` + `isSuperUser()` and all admin API routes enforce `m.Authorization` + `m.SuperUser` server-side; zero open-redirect parameters; zero raw HTML/JS sinks (`uqr` TOTP QR rendered via `<img>` data URI only); IP block/sync/session/passkey/TOTP actions use confirmation dialogs, schema validation, and idempotency keys; non-root nginx container with strict CSP and isolation headers.

### `apps/extension`
- **Manifest, iframe isolation, & domain matching (`wxt.config.ts`, `entrypoints/{content,background}.ts`, `lib/{site,passkey,origin,redirect-sign-in}.ts`)**: Strict MV3 CSP with `TRUSTED_CONTEXTS` storage access level and no `externally_connectable`; top-frame-only injection (`allFrames: false`), `sender.frameId === 0` enforcement, and 128-bit per-channel nonces preventing page-framed `inline.html` forgery; `tldts` (`allowPrivateDomains: true`) public-suffix enforcement and HTTPS downgrade blocks; release-build HTTPS/loopback server URL enforcement, server-switch lock/sign-out, and one-time 5-minute TTL redirect result reads; `e.isTrusted`-gated credential capture skipping CVV and `ownSite`.

### Out-of-Scope & Not-Tested Boundaries
- **Excluded repository paths**: `apps/main-web` and `apps/docs` were explicitly out of scope and not audited.
- **Verification boundaries**: This engagement was a source-first defensive audit supplemented by bounded local in-memory verification of Authula `v1.50.1`, Fiber `v3.5.0`, and `packages/shared` cryptographic/schema behaviors. It did **not** include live or production environment testing, external network probing, third-party SaaS security assessments (Cloudflare Turnstile, Lemon Squeezy, BorderPay, Resend, or external Google/OIDC identity providers), automated browser fuzzing, or cloud/host infrastructure review outside in-repository Dockerfiles, nginx configurations, and `docker-compose.yml`.
