# Security Audit Report — Montara Pass

## Audit Metadata
- **Commit:** `7164c8e` (`dev`, clean) · **Date:** 2026-11-27 · **In:** `apps/{api,admin-ui,extension,web-ui}`, `packages/shared` · **Out:** `apps/{main-web,docs}`
- **Prior (`c55f451`/`89f6eb5`, SEC-01–21):** 12 held (`02`–`05`,`08`–`10`,`13`–`14`,`17`–`18`,`21`); 9 gaps/regressions (`01`→24,`06`→26,`07`→31/32,`11`/`3ab1df0`→27,`12`→28,`15`→37,`16` api→23,`19`→33,`20` redirect→34).

## Executive Summary
**16 unique confirmed findings** (SEC-22–37; consolidated TOFU keying across `web-ui`/`extension`): **0 Crit, 0 High, 6 Med, 9 Low, 1 Info** + **1 Needs Validation (NV-01, no severity)**.

| Component | C | H | M | L | I | Total |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| `apps/api` | 0 | 0 | 3 | 2 | 0 | **5** |
| `packages/shared` | 0 | 0 | 1 | 1 | 1 | **3** |
| `apps/web-ui` | 0 | 0 | 1 | 2 | 0 | **3** |
| `apps/extension` | 0 | 0 | 1 | 3 | 0 | **4** |
| `apps/admin-ui` | 0 | 0 | 0 | 1 | 0 | **1** |
| **Total** | **0** | **0** | **6** | **9** | **1** | **16** |

**Fix First:** *Med* SEC-22–27 (TOTP limit, JSON/query+`cipher_version`, `createdUsers`, `passwordBits`, TOFU/rotation, `passkey.html` popup) → *Low* SEC-28–36 (paths, magic-link, `hmacKeyCache`, cross-`sub` 401/unlock/`admin-ui`, `fetchIcon`, `passkey:*`, `appUrl`) → *Info/NV* SEC-37, NV-01.
**Interactions:** SEC-25+sharing (`65536`B) freezes UIs; SEC-23+SEC-15 bricks items (client `validateKDFParams` bounds SEC-16); SEC-29→SEC-24; SEC-30 shares lock/switch boundary w/ SEC-31–33,35.

## Findings

### Medium

#### [x] SEC-22 — TOTP Rate-Limit Bypass · Med · Fixed · `apps/api`
- **Refs:** `apps/api/cmd/api/{authula.go:241-248,286-329,1111-1115;routes.go:41-50,192-201;passkey.go:182-198;oidc_flow_test.go:252-261}`, `apps/api/internal/middlewares/rate_limit.go:55-62`
- **Impact:** Actor w/ password, `authula.totp_pending` cookie & rotating IPs posts `/totp/verify` or `/verify-backup-code` w/ bogus `X-TOTP-Token`, defeating `totpRateLimit`(10/hr/acct): `totpRateLimitKey` checks header first (misses→`""`), while `totpTokenToCookie` appends via `AddCookie` behind cookie #1 so Authula validates cookie #1 at zero quota.
- **Fix:** 400 if both `X-TOTP-Token` & `authula.totp_pending` exist/differ (closes empty `Cookie: authula.totp_pending=`+header where `Request.Cookie` succeeds while `c.Cookies` is `""`); `AddCookie` only on `ErrNoCookie`; align `totpRateLimitKey`/`passkey.go:182-191`; lowercase+trim-right `c.Path()`(`:312-319`). Test: `authula_security_test.go`.

#### [x] SEC-23 — Case-Insensitive Binding vs. `MapValidator` · Med · Fixed · `apps/api`, `packages/shared`
- **Refs:** `apps/api/internal/{lib/{request_validator.go:29-74,validator/{validator.go:22-38,rules.go:65-77}},dtos/{vault.go:47-48,56-75,159-175,230-242,286-298,passkey.go:22-37},handlers/item.go:61-72,108-121,193-222,238-269,repositories/item.go:254-266,308-315}`, `apps/api/migrations/000004_create_vault.up.sql:15-17,54`, `packages/shared/src/crypto/vault.ts:410-414`
- **Impact:** Shared-item `editor` (no delete) or user sends uppercase JSON (`Cipher_Version:32767` on `PUT /v1/items/:id`; uppercase KDF on `/v1/keys`) or `?FOLDER_ID=bad`, bypassing `MapValidator` while `encoding/json` binds it: `32767` passes `CHECK(>0)`, locks via `$4>=cipher_version` & fails client SEC-15 check (permanent bricking); KDF duplicates bypass server bounds; `?FOLDER_ID=bad` panics `uuid.MustParse`(`:70`,500).
- **Fix:** Reject uppercase/colliding keys on top-level JSON & nested DTOs (`ItemImportBody.Items`,`ItemRotateKeyBody.MemberKeys`); keep `json.RawMessage` opaque (`Credential`:29 camelCase WebAuthn). Iterate raw `URI().QueryArgs()` (not `c.Queries()`); `uuid.Parse`(`:70`); cap `cipher_version<=maxCipherVersion` in `Create`(`:116`),`Update`(`:209`),`RotateKey`(`:248`),`repositories/item.go:261,313`+DB `CHECK` (`000015_cap_item_cipher_version`). Test: `request_validator_test.go`, `vault_test.go`.

#### [x] SEC-24 — `createdUsers` Skips `scrubUnverifiedOAuth2` (SEC-01) · Med · Fixed · `apps/api`
- **Refs:** `apps/api/cmd/api/{authula.go:492-519,588-653,887-905,1138-1143,1190-1216;oidc.go:107-146,168-200;flag.go:115,119}`, `apps/api/internal/middlewares/authorization.go:19,49-58`
- **Impact:** Unauth actor (`DISABLE_PASSWORD_LOGIN=false`) squats email via `email-password/sign-up` (or `magic-link/sign-in`, SEC-29) within 60s (`createdTTL`) before OAuth2/OIDC: `RegisterAfterCreate(created.mark)` makes `:635` skip scrub/`markVerified`; `/v1/*` 403 urges inbox click (attacker password stays valid). Admin OIDC promotes unscrubbed row to `super_user` (`OIDC_REQUIRE_EMAIL_VERIFIED=false`) or denies admin (`error=no-access`, default `true`).
- **Fix:** Delete `email` & `magic_link` rows+pending `email_verification`/`magic_link_sign_in_request`/`magic_link_exchange_code` in `scrubUnverifiedAccount`(`:503`); `created.take(a.UserID)` in `accountHooks.RegisterAfterCreate`(`:890-896`) on `email`/`magic_link`; check pre-existing `email`/`magic_link` before `isNew(u.ID)` and `created.take(u.ID)` on scrub. Tests: `authula_test.go`, `oidc_flow_test.go`.

#### [x] SEC-25 — Quadratic $O(n^2)$ CPU DoS in `passwordBits()` · Med · Fixed · `packages/shared`, `apps/{web-ui,extension,api}`
- **Refs:** `packages/shared/src/{password.ts:83-118,124-129,148-166;vault-export.ts:25,35-49}`, `apps/api/internal/{dtos/vault.go:21;handlers/item.go:456-476;repositories/item.go:457-484}`, `apps/web-ui/src/components/block/{tools/password-health.tsx:167;vault/item-detail.tsx:155-156,495-499}`, `apps/extension/src/popup/views/{password-health.tsx:73;full-vault.tsx:760-764,1061-1062}`
- **Impact:** Sharer (`POST /v1/items/:id/members`, no opt-in) or `editor` encrypts `login` w/ ~65k repetitive `password` (passes `maxItemDataLen=65536`/`ItemSecretSchema`), freezing UI: `passwordBits()` runs `period=2..N/2`+$O(N)$ `counted()` (~3.7B ops) synchronously on render.
- **Fix:** Slice `sample=password.slice(0,256)`, cap `period<=Math.min(sample.length/2,64)`, break `fewest<=1` (`counted()>=1`; `'ac'.repeat(32500)` has `fewest=2` so caps required). Tests: `vault-hardening.test.ts` (`bun test`) + `password.check.ts`.

#### [x] SEC-26 — TOFU Bypass, Forged Badge & Rotation MITM (SEC-06) · Med · Fixed · `apps/{web-ui,extension}`
- **Refs:** `apps/web-ui/src/{lib/crypto/peer-keys.ts:50-90,97-115;components/block/vault/share-form.tsx:75-76,98-145,157-197,203-222,231-235,296-325,381-399,440}`, `apps/extension/src/{lib/peer-pins.ts:17-68;popup/views/share-item.tsx:75-93,105-120,211-267}`
- **Impact:** Compromised server on `/v1/keys/public` (& `/members`) returns another pinned peer's `user_id`+`public_key` w/ victim email or fresh `user_id`+substituted key, defeating SEC-06: both clients key only on `user_id` & skip `recipient.email` check—forging `"Verified [pinned] key"` in both (`:89,241-247`), bypassing `acceptKeyChange`(`:107,259`), and silent rotation MITM on removal in `web-ui`(`:213-218`).
- **Fix:** Dual-key pins `(user_id,normalized email)` (+`apiUrl` in `peer-pins.ts`), returning `'changed'` on conflict; reject `recipient.email!==submittedEmail`; prompt on `status!=='matched'`(`:214`), render `'new'` peers in `changedRotationPeers`(`:231-235,381-399`), update `:440` badge. Tests: `peer-keys.test.ts`, `security-hardening.test.ts`.

#### [x] SEC-27 — In-Page `passkey.html` & Firefox Clickjacking (SEC-11) · Med · Fixed (in-page; residual accepted) · `apps/extension`
- **Refs:** `apps/extension/{wxt.config.ts:121;src/{lib/{passkey-ceremony.ts:111-115,passkey.ts:98-102,141-143,252-281,visibility.ts:36-49},entrypoints/content.ts:47,66-67,216-228,295-309,316-353,425-439,766-776,passkey/main.tsx:120-137,inline/main.tsx:101,112-142}}`
- **Impact:** Untrusted RP-origin/subdomain page occludes iframe via top-layer `pointer-events:none` popover/`<dialog>.showModal()`, defeating SEC-11 (`UP=1,UV=1` passkeys/autofill): `3ab1df0` reverted `89f6eb5` popup to in-page `passkey.html` (no IOv2/`SETTLE_MS`); `elementFromPoint` skips `pointer-events:none`, occluding `passkey.html` (Chrome/Firefox) & `inline.html` (Firefox, IOv2→`true`) while passing `checkVisibleNow()` & `isTrusted`. `visibility.ts` omits `scale`/`translate`/`rotate`/`zoom`; `:127` fails open on `!page` (mitigated until `passkey:resize`).
- **Fix:** Kept the in-page dialogs (owner's decision: passkey consent stays the corner iframe, `passkey.html` stays in `web_accessible_resources`, no popup window, no Firefox tab fallback) and closed the gaps around them: `watchTopLayer()` (`visibility.ts`) records each popover/modal/fullscreen the page opens after our host; `checkVisibleNow()` (`content.ts`) then rejects the click and re-raises our host above it, so a `pointer-events:none` top-layer overlay cannot cover inline/save/offer/passkey frames (Chrome & Firefox); `passkey.html` now runs the IOv2 observer too (shared `lib/frame-visibility.ts`); `passkey:check` fails closed on `!page`; `SETTLE_MS` on passkey clicks; `scale`/`translate`/`rotate`/`zoom` checks. **Residual (accepted):** on Firefox (no IOv2) a popover opened inside a shadow root sends no event to the document and is not seen. Test: `security-hardening.test.ts`.

### Low

#### [x] SEC-28 — Case/Multi-Slash Routing Bypasses `IPBlock` (SEC-12) · Low · Fixed · `apps/api`
- **Refs:** `apps/api/cmd/api/{server.go:49-66,101;routes.go:62-101,152-170,212-215,248,266}`, `apps/api/internal/{handlers/{key.go:66-90,passkey.go:71-82};middlewares/ip_block.go:131-142}`
- **Impact:** Stolen session sends `PUT /v1/Keys`(`//`), `POST /v1/Passkeys/register/begin//`, `GET /v1/Keys/public//`, bypassing `IPBlock` (20/15m) on 403/429 (bounded 120/10/20/min): Fiber routes case-insensitively while `failedAttempt` trims one `"/"`.
- **Fix:** Applied `normalizePath` (`strings.ToLower(strings.TrimRight(p,"/"))`) in `failedAttempt`, `isAuthSessionPath`, `totpRateLimitKey`, `requirePassword`, `requireTurnstileWithCaller`, `sessionAudience`, `cors.Config.Next`; enabled `CaseSensitive:true` in Fiber config; gated `PUT /v1/keys` 429 on `MethodPut`. Test: `routes_test.go`.

#### [x] SEC-29 — Turnstile Bypass via `/v1/auth/magic-link/sign-in` · Low · Fixed · `apps/api`
- **Refs:** `apps/api/cmd/api/{turnstile.go:26-32,58-72;authula.go:754-776,901-905,1001-1013,1055-1058;routes.go:185-189,192-201;flag.go:119,222-224;password_login_test.go:46}`
- **Impact:** Unauth bot posts `{"email":"<target>"}` w/o Turnstile (`DISABLE_PASSWORD_LOGIN=false`), bypassing `requireTurnstile`: unused `magiclinkplugin` (`DisableSignUp:false`, zero callers) is absent from `turnstileActions`, permitting sign-ups, Resend spam & Lemon Squeezy `saveCustomer` (30/min/IP, 10/min/email; feeds SEC-24).
- **Fix:** Disabled unused `magiclinkplugin` (`Enabled:false`) and added `authBasePath+"/magic-link/sign-in":"magic-link"` to `turnstileActions` as defense-in-depth. Test: `turnstile_test.go`.

#### [x] SEC-30 — TOTP Secrets Retained in `hmacKeyCache` · Low · Fixed · `packages/shared`, `apps/{web-ui,extension}`
- **Refs:** `packages/shared/src/totp.ts:156-181,191,215-218`, `apps/web-ui/src/{lib/{stores/vault.ts:44-79,85-87,auth/email-auth.ts:160-163,171-182};hooks/use-sign-out.ts:12-16}`, `apps/extension/src/popup/app.tsx:128-177,202-213`
- **Impact:** Heap/DevTools observer or next user in same SPA/`?view=full` tab after User A views/copies TOTP & locks/signs out: `hmacKeyCache`(`:157`) retains <=512 plaintext Base32 secrets & HMAC keys w/o TTL/clear API.
- **Fix:** Exported `clearTotpKeyCache()` with SHA-256-hashed cache keys and generation guard; invoked in `vault.ts:setKeys` on lock/account switch and in `popup/app.tsx` on lock, sign-out, and `sub`/session changes. Test: `mfa-authenticator.test.ts`.

#### [x] SEC-31 — Post-401 Refresh Replays Under New Account (SEC-07) · Low · Fixed · `apps/web-ui` *(parity: `admin-ui`,`extension`)*
- **Refs:** `apps/web-ui/src/lib/api/{client-fetch.ts:53,85-96,120-152;services/{item.ts:27-93,folder.ts:16-29}}` *(parity: `apps/admin-ui/src/lib/api/client-fetch.ts:48-62,95-111`,`apps/extension/src/lib/api.ts:86-129`)*
- **Impact:** User A write gets 401 while User B signs into Tab 2, breaking SEC-07: `request()` tracks no initial `sub`, `refreshTokens()` returns on `nextSub!==prevSub`, and `:139` replays User A's body under User B's token (same in `admin-ui`/`extension`).
- **Fix:** Captured `initialSub` before request across `web-ui`, `admin-ui`, and `extension`; aborted post-401 replay and skipped wiping new account tokens/cookies on `sub` change. Tests: `vault-sync.test.ts`, `session-cache.test.ts`, `security-hardening.test.ts`.

#### [x] SEC-32 — In-Flight Unlock Binds User A Keys to User B (SEC-07) · Low · Fixed · `apps/web-ui`, `packages/shared`
- **Refs:** `apps/web-ui/src/{lib/{stores/vault.ts:55-79,160-169,177-219,api/client-fetch.ts:92};components/block/vault/vault-gate.tsx:47,84,122-159}`, `packages/shared/src/auth/token-storage.ts:10-11,67-75`
- **Impact:** Tab 1 on `UnlockForm` past 15m (`getStoredSessionSubject()===null`) unlocks as User A while User B signs into Tab 2: `account-switch` skips `locks` increment when `state.keys===null`(`:160-169`), unmount doesn't cancel closure, `begunSubject===null` lets `finish(keysA)` call `setKeys(keysA,'user-b')` (passes write guards); `state.subject===null` fails open (`:186`,`client-fetch.ts:92`).
- **Fix:** Always invoke `lockVaultLocally({clearAllQueries:true})` on `account-switch` (even when `state.keys===null`), fail closed on `state.subject===null`, bind `startUnlock(expectedSubject)` to `userKeys.user_id`/`profile.user.id`, and guard unmount cancellation. Test: `vault-sync.test.ts`.

#### [x] SEC-33 — Cross-Tab Cache Isolation Bypass (SEC-19) · Low · Fixed · `apps/admin-ui`, `packages/shared`
- **Refs:** `apps/admin-ui/src/{lib/{auth/{email-auth.ts:91-118,handler.ts:14-19},api/client-fetch.ts:32-36,48-62,95-119};routes/(app)/route.tsx:10-29;components/block/security/two-factor.tsx:39-100}`, `packages/shared/src/{auth/token-storage.ts:24-42,61-80;react/query-client.ts:8-14}`
- **Impact:** Local user/Admin B uses Tab 1 after Admin A signs out, hits 401, or switches in Tab 2, breaking SEC-19 (leaks cached admin/security/TOTP views; stale-UI cross-account mutations): no `BroadcastChannel`/`storage`/`visibilitychange` or `sub` tracking (`:115` skips `queryClient.clear()`).
- **Fix:** Added `apps/admin-ui/src/lib/auth/session-sync.ts` (`BroadcastChannel`/`storage`/`visibilitychange`/JWT `sub`), cleared cache & broadcast on sign-out/401/account-switch, checked `sub` in `requireSession()`/`startSession()`, and aborted post-401 replay on `sub` change. Test: `session-cache.test.ts`.

#### [x] SEC-34 — `fetchIcon()` Redirects Before `res.url` Check (SEC-20) · Low · Fixed · `apps/extension`
- **Refs:** `apps/extension/{wxt.config.ts:6,118;src/{lib/icon.ts:19-83,101-124,161-173,201-233,261-289,inline/main.tsx:392,passkey/main.tsx:152,popup/{views/{items.tsx:221,add-item.tsx:47,item-form.tsx:102},use-vault-items.ts:74}}}`
- **Impact:** Untrusted origin on login/passkey/QR save returns 3xx redirects to loopback/LAN/metadata/cross-origin via `/favicon.ico` or uncapped `<link rel="icon">`, bypassing SEC-20: `get()`(`:165`) uses `redirect:'follow'` (`credentials:'omit'`,`no-referrer`) and checks `res.url` post-redirect—blind GET side effects & 5s port-scan oracle (`:56-68` checks private IPv4 in `::ffff:`, omitting `100.64.0.0/10`,`::/96`,`64:ff9b::/96`,`ff00::/8`, non-private `::ffff:`).
- **Fix:** Switched `get()` to `redirect:'manual'` with `isAllowedIconUrl(Location)` validation up to 2 hops (rejecting `opaqueredirect`), capped `linkedIcons()` at 4, and expanded `isPrivateOrLoopbackHost()` (CGNAT, multicast/reserved, `::ffff:*`, `::/96`, `64:ff9b:*`, `ff00::/8`, `100::/64`, `2001:db8::/32`). Test: `security-hardening.test.ts`.

#### [x] SEC-35 — Pending Passkey Ceremonies Survive Sign-Out/Switch · Low · Fixed · `apps/extension`
- **Refs:** `apps/extension/src/{lib/{session.ts:197-209,passkey-ceremony.ts:6-7,99-115,api.ts:95-98,124-127,150-156,305-308};passkey/main.tsx:291-297,321-332,371-396;inline/firefox.ts:16-71;entrypoints/background.ts:154-156}`
- **Impact:** Account A's `passkey:<id>` (5m TTL) survives sign-out/401 into Account B's unlock (`:198-200`): `clearAllPending()` omits `passkey:*` & `passkey/main.tsx` watches only `VAULT_SESSION_KEY`, loading Account B's passkeys into Account A's frame.
- **Fix:** Added `TOKENS_KEY` removal/`sub`-change listener in `background.ts` calling `cancelAllPasskeyCeremonies()` + clearing `pending:*`; swept `passkey:*` keys/alarms in `clearAllPending()`; watched `changes[storageKey]` in `passkey/main.tsx`→`finish()`. Test: `security-hardening.test.ts`.

#### [x] SEC-36 — Missing HTTPS on Self-Hosted `appUrl` (`a0d8227`) · Low · Fixed · `apps/extension`
- **Refs:** `apps/extension/src/{lib/{schemas.ts:14-18,24-43,origin.ts:29-38,storage.ts:26-29};popup/{app.tsx:272,vault-sidebar.tsx:105,130,views/{settings.tsx:51-61,118,210,225,239,346-362,388,sign-in.tsx:233,244,full-vault.tsx:281}}}`
- **Impact:** MITM when self-hosted user saves non-loopback `http://` `appUrl` in release builds and opens vault/auth/export links (no bearer tokens sent), bypassing `serverAllowed()`: `a0d8227` checked `originOf(value.appUrl)` w/o `serverAllowed(appOrigin)`(`:40-42`).
- **Fix:** Enforced `serverAllowed(appOrigin)` in `ServerFormSchema` and guarded all rendered/opened `appUrl` links via `safeAppUrl()` across `app.tsx`, `vault-sidebar.tsx`, `settings.tsx`, `sign-in.tsx`, and `full-vault.tsx`. Test: `security-hardening.test.ts`.

### Informational

#### [x] SEC-37 — Partial SEC-15 AAD: `itemAad` Omits `item.id` · Info · Fixed · `packages/shared`, `apps/api`
- **Refs:** `packages/shared/src/crypto/vault.ts:63-68,357-372,380-422,463-502`, `apps/api/internal/handlers/item.go:113-128,156-174`
- **Impact:** Compromised server transplants `(encrypted_data,cipher_version,encrypted_item_key)` across same-type items keeping target `id`/folder/favorite/activity (minimal: server already controls listings/sharing/activity; only preserves UUID).
- **Fix:** Accepted optional client UUIDs in `POST /v1/items` & `/v1/items/import`, mapped PK collisions→409, and added `cipher_version:3` with AAD `item:v3:${item.id}:${item.type}` across encrypt/rotate/decrypt (preserving v1/v2 backward compatibility). Tests: `vault-security.test.ts`, `vault-hardening.test.ts`, `vault_test.go`.

## Needs Validation

#### [x] NV-01 — Pre-Downscale Bitmap Allocation in `readQrFromImage()` *(No Severity)* · Mitigated · `packages/shared`
- **Refs:** `packages/shared/src/qr-scan.ts:9,17-52`, `apps/web-ui/src/components/block/vault/totp.tsx:106-121`, `apps/extension/src/popup/totp.tsx:20-33,88-100`
- **Missing Fact:** `readQrFromImage()`(`:46`) calls `createImageBitmap(image)` w/o byte/dimension check before `MAX_QR_EDGE=1600` downscale; whether an extreme-dimension PNG/WebP bomb OOM-crashes Chromium/Firefox vs. rejects into `catch` depends on browser decoder caps.
- **Plan & Fix:** Preventively enforced `MAX_QR_IMAGE_BYTES` (10 MiB), `MAX_QR_SOURCE_EDGE` (8192 px), and `MAX_QR_SOURCE_PIXELS` (25M px) with JS PNG/GIF/WebP/JPEG/BMP header dimension parsing in `readImageDimensions()` before `createImageBitmap()`. Test: `qr-scan.test.ts`.

## Audited & Verified Sound (`7164c8e`)
- **`apps/api`:** `sessionAudience`, unverified sign-in/magic-link/TOTP trusted-device purge, rate-limit split(`4ead840`/`d23a8ab`), `TrustProxy`, `uid`/`item_members`+FK, `CanChangeItemType`, `FOR UPDATE`, SQL params, single-use WebAuthn, `extensionRedirects` fragment(`no-store`), Lemon Squeezy HMAC, BorderPay replay guard, `CrossOrigin`, `Idempotency`, Helmet, `nonroot`.
- **`packages/shared`:** SEC-02 SPKI/local rotation, SEC-06 fingerprint, SEC-15 nonces/AAD/`cipher_version`/v1 bounds, SEC-16 `validateKDFParams`, PRF HKDF, SEC-05 `ItemSecretSchema`/`Map` icons/`linkOf`, `otpauth://totp/`.
- **`apps/{web-ui,admin-ui}`:** SEC-18 OIDC cookies/`?error=` allowlist/hardcoded redirects, SEC-21 scrub, SEC-17 UUID/`encodeURIComponent`, no raw HTML/`eval`, Milkdown, `ErrorBoundary`, `CameraScan`, `nginx-unprivileged`+strict CSP/COEP/COOP/CORP/`no-referrer`.
- **`apps/extension`:** MV3 CSP(`TRUSTED_CONTEXTS`), `dropFlaggedCode()`, `frameCall`, top-frame injection, 128-bit nonces, SEC-03/08 origin/opaque checks, `tldts`/HTTPS-downgrade, SEC-09/10 `sub`-bound vault/`expiresAt`/listeners, SEC-20 owner icon guard, user-click QR/`NotesView`.
- *Scope:* Source-first read-only review; excludes `apps/{main-web,docs}`, live probing, SaaS, fuzzing, cloud.
