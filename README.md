# montara-pass

Bun monorepo.

| Path             | Stack                                  | Deploy                      |
| ---------------- | -------------------------------------- | --------------------------- |
| `apps/api`       | Go, Fiber v3, PostgreSQL, golang-migrate | Docker (`apps/api/deploy/Dockerfile`), the API only |
| `apps/web-ui`    | Vite SPA, TanStack Router, React 19    | nginx image (`apps/web-ui/deploy/Dockerfile`), calls the API on its own origin (`API_PUBLIC_URL` at container start) |
| `apps/admin-ui`  | Vite SPA, TanStack Router, React 19    | nginx image (`apps/admin-ui/deploy/Dockerfile`), calls the API on its own origin (`API_PUBLIC_URL` at container start) |
| `apps/extension` | Browser extension (Manifest V3), WXT + React | Load `dist/chrome` or `dist/firefox` |
| `apps/main-web`    | vinext on Cloudflare Workers           | `cf` / `vinext-cloudflare deploy` |
| `apps/docs`   | TanStack Start, Fumadocs on Cloudflare Workers | `cf deploy` |

## Requirements

Bun 1.4, Node >= 22, Go 1.27, Docker.

## Setup

```sh
bun install
cp apps/api/.env.example apps/api/.env   # fill in APP_SECRET, RESEND_API_KEY, SUPER_USER
cp apps/web-ui/.env.example apps/web-ui/.env         # optional; the defaults work
bun run db:up       # postgres on localhost:5432 (override: POSTGRES_PORT=55432)
bun run migrate:up
```

## Development

```sh
bun run dev:web-ui   # http://localhost:3000, calls the API on :8080 (VITE_API_URL)
bun run dev:admin-ui   # http://localhost:3001, calls the API on :8080 (VITE_API_URL)
bun run dev:main-web   # http://localhost:5173 (Workers runtime via @cloudflare/vite-plugin)
bun run dev:api      # http://localhost:8080/health
bun run dev          # everything in parallel
```

## Lint, format and commits

```sh
bun run lint         # oxlint (.oxlintrc.json)
bun run lint:fix
bun run format       # oxfmt (.oxfmtrc.json; apps/main-web keeps its own style)
bun run format:check
```

`bun install` sets up two git hooks with husky: `pre-commit` refuses a staged
file that grows past 5,000 tokens (`scripts/check-file-size.mts`), then runs
lint-staged (oxlint and oxfmt on the staged files), and `commit-msg` runs
commitlint, which only accepts
[conventional commits](https://www.conventionalcommits.org). The release
workflow reads those messages to pick the next version.
`bun run check:file-size` (or `--all`) runs the size check on the working tree.

Dependencies are installed with Bun (`bun.lock`, `bunfig.toml`): a version
must be a day old before it is installed, the overrides that lift vulnerable
versions are in `package.json` (`bunfig.toml` says why each exists), and only
`trustedDependencies` may run install scripts.

## Migrations

SQL files live in `apps/api/migrations` and are embedded in the binary.

```sh
bun run --filter @montara-pass/api migrate:create add_something
bun run migrate:up
bun run migrate:down                                       # rolls back everything (localhost only)
bun run --filter @montara-pass/api migrate:refresh     # down + up
bun run --filter @montara-pass/api migrate:force 2     # after a failed migration
bun run --filter @montara-pass/api migrate:version
```

`down` and `refresh` delete all data, users included, so they refuse a
database that is not on localhost unless `--allow-remote` is passed.

## Server

Structure follows [gofi](https://github.com/masb0ymas/gofi): Fiber v3 with
[Authula](https://github.com/Authula/authula) embedded at `/v1/auth`
(email & password, magic link, Google; session cookie or
`Authorization: Bearer <access_token>`). Requires PostgreSQL 18 (`uuidv7()`).

Every setting is an environment variable, or the flag of the same name
(`go run ./cmd/api -h`); see `apps/api/.env.example`.

- Authula keeps its tables in the `authula` schema and creates them on boot.
  `public.users` mirrors `authula.users` and adds the application `role`.
- `SEED_ON_BOOT=true` creates the `SUPER_USER` account with the `super_user`
  role, the only one that sees every customer's billing and syncs the plans.
### Vault

The password vault is end-to-end encrypted: clients encrypt everything and the
server stores ciphertext and wrapped keys only (base64 in JSON), so it cannot
search or sort by content. All routes need a signed-in user.

| Route | Purpose |
|---|---|
| `GET/POST/PUT /v1/keys` | The caller's key set; `PUT` re-wraps the vault key after a master password change |
| `GET /v1/keys/public?email=` | Public key of the user to share with |
| `/v1/folders` | The caller's own folders (encrypted names) |
| `/v1/items` | Items; `?folder_id=`, `?type=`, `?trashed=true` |
| `PUT /v1/items/:id/placement` | The caller's own folder and favorite flag for an item |
| `/v1/items/:id/members` | Share with a user (`editor` or `viewer`), change a role, revoke or leave |
| `PUT /v1/items/:id/key` | Re-encrypt under a new item key after revoking a member |

The master password is separate from the sign-in password and never reaches
the server. An item update names the `revision` it read; a stale one answers 409.

- `apps/api/cmd/api` has an integration test, skipped unless `TEST_DB_DSN`
  points at a PostgreSQL 18 database it may wipe. `TEST_REDIS_URL` adds the
  tests of the rate limiter and idempotency keys shared through Redis.

## App

`apps/web-ui` is the vault UI: a Vite single-page app with TanStack Router,
structured as `src/routes` plus `src/components/{ui,block,layout}`, `config`,
`data`, `hooks`, `lib` and `types`. It talks to the Go API with a bearer token.

The API lives on its own origin (`api.`): in development Vite proxies `/v1` to
the API, and in production the bundle calls `API_PUBLIC_URL` cross-origin, so
`CORS_ALLOWED_ORIGINS` lists the UI origins. The app's nginx image
(`apps/web-ui/deploy`) serves the bundle only, with a fallback to `index.html`
for client routes.

- `lib/api`: one `fetch` client (`client-fetch.ts`, refreshes the access token
  on a 401), then `services` (HTTP) and `queries` (TanStack Query options).
- `@montara-pass/shared` (`packages/shared`): the code the app and the
  extension share. `api/models` and `api/dtos` (zod), and `crypto`, the
  end-to-end encryption. Argon2id turns the master password
  into the master key; that unwraps the vault key (folder names, private key);
  the RSA-OAEP private key unwraps one AES-256-GCM key per item. Sharing wraps
  the item key with the recipient's public key.
- The unlocked keys live in memory only (`lib/stores/vault.ts`): a reload
  locks the vault and asks for the master password again.
- Routes: `/sign-in`, `/sign-up`, `/vault`, `/folders`, `/trash`,
  `/billing`, `/profile`.

## Browser extension

For optional shared unlock across browser profiles on Windows, Linux and macOS, see the [desktop agent](apps/desktop-agent/README.md).

`apps/extension` fills and saves logins from the vault in Chrome (and other
Chromium browsers) and Firefox 140+. It shares `packages/shared` with the web
app, so both read and write the same ciphertext.

```sh
bun run build:extension   # writes apps/extension/dist/chrome and dist/firefox
```

- **Chrome**: `chrome://extensions` → enable Developer mode → Load unpacked →
  `apps/extension/dist/chrome`.
- **Firefox**: `about:debugging#/runtime/this-firefox` → Load Temporary
  Add-on → `apps/extension/dist/firefox/manifest.json`.

Sign in, then unlock with the master password. The vault must already exist:
create it in the web app first.

- The unlocked keys are kept in the browser's in-memory session storage, so
  the popup does not ask again each time it opens. They are cleared after 15
  minutes without use, when the browser closes, and on Lock.
- **Fill** is offered only for a login whose saved URL belongs to the page in
  the active tab. A badge in login fields opens the same list under the field.
  A page that asks for a login is offered those logins in its top right
  corner as soon as it opens; picking one fills the form.
- **Passkeys**: a script in the page's own world stands in for
  `navigator.credentials` (top frame only). With the vault unlocked, a prompt
  offers to save a new passkey or to sign in with a saved one; the key (ES256)
  is kept in the login's encrypted content, so the server needs no change and
  the passkey works on any computer the vault is unlocked on. Whatever the
  vault cannot answer goes to the browser's own passkeys, unchanged. A
  passkey always reports the user as verified: that means the vault was
  unlocked with the master password within the auto-lock time, not that
  anyone was asked again for this sign-in.
  `node apps/extension/src/lib/passkey.check.ts` checks the signing.
- **Full screen** in the popup opens the vault in a tab: filters, the list and
  the selected item side by side, with reveal, copy, add, edit and share.
  Folders, and changing who has an item, stay in the web app.
- Forms are TanStack Form, set up as its form composition guide has it
  (`apps/extension/src/popup/form`): a view names its fields and picks a
  bound component for each. They are checked with zod, by the web app's own
  schemas where it has one and by `src/lib/schemas.ts` otherwise.
- The build points at `https://app.montarapass.com`; Settings → Server →
  Self-hosted takes the URL of another server.
  `bun run --filter @montara-pass/extension watch` runs it against the local servers instead
  (`apps/extension/.env.example`), in a Chrome that WXT opens with the extension loaded
  and reloads on each change (`watch:firefox` for Firefox).

## Docs

`apps/docs` is the documentation site: TanStack Start with
[Fumadocs](https://www.fumadocs.dev), pages as MDX under `content/docs`.

```sh
bun run dev:docs    # http://localhost:5174
```

## Docker

Every app has its own image, with its Dockerfile under `apps/<app>/deploy`:

```sh
docker build -f apps/api/deploy/Dockerfile -t montara-pass/cloud/api apps/api
docker build -f apps/web-ui/deploy/Dockerfile -t montara-pass/cloud/web .
docker build -f apps/admin-ui/deploy/Dockerfile -t montara-pass/cloud/admin .
```

The API is its own Go module, so it builds from `apps/api`; the UIs install
from the workspace lockfile and build from the root. The API answers only
under `/v1`, on its own domain (`api.`); each UI is nginx serving its
bundle, with the API's origin read from `API_PUBLIC_URL` at container start
(served as `/config.js`), so the browser calls the API cross-origin (`CORS_ALLOWED_ORIGINS` lists the UI
origins).
`--build-arg EDITION=community` on the API and the web UI builds the Community
Edition (`montara-pass/community/api`, `montara-pass/community/web`): one
self-hosted user, no sign-up and no sharing, so it needs `SEED_ON_BOOT=true`
and `SUPER_USER`.

### Dokploy

`deploy/docker-compose.yml` runs PostgreSQL 18, Redis, and the `api`,
`web-ui` and `admin-ui` images, built from this repository. In Dokploy, create
a Compose service, set the compose path to `./deploy/docker-compose.yml`,
paste `deploy/.env.example` into the Environment tab and fill it in, then add
three domains: `api` on port 8080 (the API's public origin), `web-ui` on port
3000 and `admin-ui` on port 3001.

## Deploy web (Cloudflare Workers)

The Worker is described in `apps/main-web/cloudflare.config.ts` (name, entrypoint,
compatibility date, the `ASSETS` binding) and deployed with Cloudflare's `cf`
CLI; there is no `wrangler.jsonc`. `cf` and `@cloudflare/vite-plugin` 2 are
still beta releases.

```sh
cd apps/main-web && bunx cf auth login
bun run deploy:main-web                                   # builds, then deploys
bun run --filter @montara-pass/main-web start            # serve the build locally
```

## Deploy docs (Cloudflare Workers)

The Worker is described in `apps/docs/cloudflare.config.ts` (name, entrypoint,
compatibility date, the `docs.montarapass.com` domain) and deployed with the `cf`
CLI, like `apps/main-web`; every page is at the root.

```sh
cd apps/docs && bunx cf auth login
bun run deploy:docs                                  # builds, then deploys
bun run --filter @montara-pass/docs preview         # serve the build locally
```

## Releases

Versions follow conventional commits and are cut from `main` by three
workflows in `.github/workflows`:

1. **Release Prepare** (run manually on `main`) bumps the version in every
   `package.json`, writes `CHANGELOG.md` and opens a `chore: release vX.Y.Z` PR.
2. **Release Publish** runs when that PR merges: it tags the commit, creates
   the GitHub release and starts the Release workflow.
3. **Release** pushes one image per app to `ghcr.io/montara-project/`:
   `montara-pass/cloud/api`, `montara-pass/cloud/web` and
   `montara-pass/cloud/admin` (with `montara-pass/community/api` and
   `montara-pass/community/web` for the Community Edition), and deploys
   `apps/main-web` and `apps/docs` to Cloudflare Workers.

It needs the repository secrets `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`. The UI images carry no API origin: set
`API_PUBLIC_URL` on their containers.

**React Doctor** comments on pull requests and scans `main`; it is advisory
and never fails a check.
