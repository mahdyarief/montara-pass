---
target: "sign-in pages: web-ui, admin-ui, extension"
total_score: 28
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/Users/masb0ymas/Work/Projects/montara-projects/montara-pass/sign-in: web-ui login-form, admin-ui sign-in, extension popup sign-in"
timestamp: 2026-11-22T00-41-20Z
slug: admin-ui-sign-in-extension-popup-sign-in-12585a5a
---
# Sign-in critique — web-ui · admin-ui · extension

Method: dual-agent (A: 48471772 design review · B: 9d109906 detector + mechanical evidence)

## Design Health Score

| # | Heuristic | web | admin | ext | Key issue |
|---|-----------|-----|-------|-----|-----------|
| 1 | Visibility of system status | 3 | 3 | 3 | Busy labels instead of spinners; signInOptions fetch can swap the form after first paint |
| 2 | Match system / real world | 4 | 4 | 4 | "Account password" vs "Master password" disambiguated; admin names the audience ("super user") |
| 3 | User control and freedom | 3 | 2 | 3 | Admin's AuthCard has no foot — no forgot/recovery path at all |
| 4 | Consistency and standards | 3 | 2 | 3 | Admin textLink has no underline at rest, against its own spec; method order differs per app |
| 5 | Error prevention | 3 | 3 | 3 | Zod gates submit; extension pre-gates https before sending |
| 6 | Recognition rather than recall | 3 | 3 | 3 | Inset labels persist; all methods visible |
| 7 | Flexibility and efficiency | 3 | 2 | 2 | Admin has no passkey at step one; extension TOTP lacks "use a passkey instead" |
| 8 | Aesthetic and minimalist | 4 | 3 | 3 | One Blue Rule held; admin link affordance; extension's 3-button outline stack |
| 9 | Error recovery | 3 | 3 | 3 | role="alert" beside its field; recovery hint quality depends on API message |
| 10 | Help and documentation | 2 | 2 | 2 | Nothing explains a passkey to a first-timer; admin points nowhere |
| **Total** | | **30** | **26** | **27** | Combined ~28/40 — Good (28–35) |

## Design Specificity Verdict

**LLM assessment**: Genuinely grounded, carried by copy and constraint-handling rather than visual novelty — correct for Operate mode. web-ui: the note "Sign in with your account password" exists only because the product has two passwords, and rewrites itself when password login is disabled. admin-ui: "Sign in to {app} as a super user" and the "Account password" label — best disambiguation of the three — but its DESIGN.md is a stale copy of web-ui's (wrong name, wrong path, drifted warn token). extension: the most specific — chrome.identity gating, redirect-result stash surviving popup close, self-hosted appUrl in "Create one", Firefox-Android full-tab. The interchangeable part is the card+form factor, a deliberate and defensible choice.

**Deterministic scan**: `impeccable detect` exit 0 on all three target sets — 0 findings across 22 files — but in regex-matching mode only: parsed-page rules (contrast, tiny text, element-level) did not run. The zero is reduced coverage, not a verified-clean render. No suppressions exist (no config.json ignores, no impeccable-disable comments). Mechanical evidence corroborates the review: 48px buttons and 58px fields in all three, correct autoComplete everywhere (username / current-password / one-time-code), aria-invalid + describedby + role="alert" wired, icon-only buttons all named (aria-label + aria-pressed), target="_blank" links carry rel="noreferrer", busy/disabled states on every submit and provider button.

**Visual overlays**: not available this session — no agent-side browser tool exists, only a user-facing preview, so live-server injection and the [Human] tab were skipped. Fallback signal: regex-mode detector + mechanical source verification.

## Overall Impression

A real "auth grammar" — the same sentence spoken in three dialects: identical 58px inset-label field on card tone, 48px/12px-radius filled submit, outlined alternates, faint-underline text links, role="alert" errors beside their field. Copy discipline holds the north star everywhere. The weak seams are cross-app drift: the passkey — the product's flagship sign-in — is ordered and even offered inconsistently; two edge states render dead-end screens; and the admin panel, the most security-sensitive door, has the thinnest affordances. Biggest opportunity: make the passkey story coherent across all three doors and give every configuration a survivable screen.

## What's Working

1. **Copy discipline holds the north star.** Declarative sentences, controls name their action, errors name the way out. Best exhibit: the forgot-password note — "This resets your account password, not your master password, which no one can reset."
2. **Accessibility mechanics are engineered, not bolted on.** aria-invalid + describedby wiring, aria-pressed show/hide buttons, decorative alt=""/aria-hidden marks, reduced-motion rules beside every transition, Edge Rule ≥3:1 enforced by token. B's mechanical pass found zero unnamed icon buttons and zero autoComplete misses in all three apps.
3. **The failure moment is handled with restraint.** Errors are quiet danger text under the password box with values preserved; passkey cancellation is silent rather than an error; the backup-code note answers panic before it's asked ("Each one works once").

## Priority Issues

- **[P1] Passkey ordering and availability disagree across the three doors.** Passkey is first in web-ui, last in the extension (below Google and OIDC), and absent entirely from admin's step one — while web and admin TOTP steps offer "Use a passkey instead", the extension's TotpStep does not. The operator, most likely to own a passkey, must always type the account password.
  - **Why it matters:** the passkey is the product's flagship (PRF unlocks the vault, no master password). Burying or omitting it teaches users the password path is the real one and breaks muscle memory across doors.
  - **Fix:** one order everywhere — recommended-first (passkey, then SSO buttons); wire the passkey second-factor path into the extension TotpStep; add the passkey button to admin step one.
  - **Suggested command:** `$impeccable layout`

- **[P1] Dead-end sign-in screens when password login is disabled.** Admin renders an empty form — no fields, no buttons — under a note that still says "Sign in to {app} as a super user". web-ui rewrites its note but can render zero buttons when no providers are enabled. The extension's note can name providers whose buttons were gated off by missing chrome.identity (Firefox Android).
  - **Why it matters:** an empty "Sign in" card is the worst possible screen in an auth product — it reads as broken, not configured.
  - **Fix:** when loaded options leave no methods, render an explicit state ("This server has no sign-in method enabled" / on admin: name the server config) rather than an empty form; make admin's note adapt as web-ui's does; consider a disabled-with-reason button instead of vanishing on Android.
  - **Suggested command:** `$impeccable harden`

- **[P2] Admin's text links break the system's own link affordance.** textLink has no underline at rest — "Use a backup code" and "Back to sign in" read as plain muted text until hovered; spec prescribes a faint underline that firms on hover.
  - **Why it matters:** links that don't look like links fail recognition and are invisible in static scan — a real cost on a screen whose foot is all links.
  - **Fix:** port web-ui's authLink (faint decoration-border underline at rest).
  - **Suggested command:** `$impeccable polish`

- **[P2] The admin sign-in has no way out.** AuthCard accepts no foot; the route offers no forgot-password, no pointer to server config. A locked-out operator gets a form that keeps failing.
  - **Why it matters:** user control/freedom and the product's own voice rule — errors name the way out; here the screen itself is the dead end.
  - **Fix:** add a foot slot to AuthCard and a muted line such as "Forgot the super user password? Reset it in the server configuration."
  - **Suggested command:** `$impeccable clarify`

- **[P3] Field label dodges the two-password rule; button physics drift both ways.** web-ui and extension label the field "Password" while the note says "account password" (admin got it right). Extension applies the primary's brighten/scale to every .auth-submit including secondaries; web-ui's primary hover is bg-primary/90, not the spec'd brightness(1.1).
  - **Why it matters:** unnamed "Password" relies on the user having read the note; the physics drift dissolves a named rule into noise.
  - **Fix:** rename the label to "Account password" in web-ui and extension; scope .auth-submit hover/active to :not(.secondary); pick one truth for primary hover.
  - **Suggested command:** `$impeccable polish`

## Persona Red Flags

- **Jordan (first-timer):** "Sign in with a passkey" is the most exotic method with zero explanation — a bare OS prompt that may dead-end if she owns no passkey. Counterpoint: "No account yet? Create one" is well-placed; admin's "super user" copy warns her she's in the wrong building.
- **Sam (screen reader / keyboard):** Strongest area mechanically — proper htmlFor/id, aria wiring, labelled icon buttons. Flags: admin's non-underlined textLink is secretly a button; web-ui field id comes from field.name (admin fixed this with useId — fix never propagated back); verify Tabler icons inside web-ui buttons are aria-hidden; decoration-border link underline (~1.3:1) is spec'd faint but near-invisible.
- **Casey (one-handed mobile / Firefox Android):** Full-tab layout and generous targets good; .auth-link text links (~24px) sit at the WCAG minimum. Real break: redirects=false on Android hides Google/OIDC — correct — but if the server also disabled password login the note still names them while no buttons render: a total dead end on exactly her platform.
- **Alex (power user / admin operator):** No passkey on admin step one — retypes the account password every session while consumers get one-touch entry; the passkey exists only after the password (worst of both). OIDC-only server renders him an empty form.

## Minor Observations

- web-ui field-id collision risk: id={field.name}; admin fixed with useId — never propagated back (also OtpField/FieldLabel pair).
- Mixed validation registers: "The password field is required." beside zod's "must be a valid email address" — two voices under adjacent fields.
- web-ui never sets document.title; admin does ("Sign in · {app}").
- Error fallback strings differ: 'Sign-in failed' (web) vs 'Sign-in failed. Try again.' (admin).
- logo-128.png rendered at 72px is ~1.78× — soft on 2× displays; extension ships 256px for the same mark.
- .auth-submit margin-top 6px atop the 14px gap makes buttons 20px apart where everything else is 14 — unrecorded intent.
- At max config (Google + OIDC + passkey + fields + links) the extension view can exceed the 600px popup height, pushing "Forgot your password?" and "Server settings" below the fold.
- Nice details to keep: .auth ::selection tint; whitespace-pre-line on errors; "The password goes as typed: a space is part of it".

## Questions to Consider

1. If the passkey signs in AND unlocks the vault without a master password, why does the extension rank it below Google — and why can't the admin's operators use it at all?
2. Should three identically-weighted 48px outline buttons stack under the One Blue button, or does "Other ways to sign in" say the hierarchy more honestly?
3. When a deployment disables password login and offers no providers, is an empty "Sign in" card a configuration error the UI should name, or a state the route shouldn't exist for?
4. Is a hidden capability kinder than a disabled button with one line saying "not available in this browser" (extension SSO on Firefox Android)?
