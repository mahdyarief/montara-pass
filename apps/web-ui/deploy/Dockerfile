# syntax=docker/dockerfile:1

# The web app: the Vite build, served by nginx as a static site. The API
# (apps/api/deploy) lives on its own origin, which the bundle calls
# cross-origin — API_PUBLIC_URL is read at container start, and the API's
# CORS_ALLOWED_ORIGINS must list this app's origin.
#
# Build context: repository root (bun installs from the workspace lockfile)
#   docker build -f apps/web-ui/deploy/Dockerfile -t montara-pass/web-ui .
#   docker build -f apps/web-ui/deploy/Dockerfile --build-arg EDITION=community -t montara-pass/web-ui-community .
#   docker run -p 8080:3000 -e API_PUBLIC_URL=https://api.example.com montara-pass/web-ui
#
# EDITION must match the API image's. API_PUBLIC_URL is the API's origin the
# bundle calls (served as /config.js) and the CSP's connect-src; unset, the
# bundle calls the page's own origin and the CSP is 'self' only.

# The bundle is static, so it is built once on the builder's own architecture.
FROM --platform=$BUILDPLATFORM oven/bun:1.4-alpine AS build

# No git in the build context: skip husky's prepare hook.
ENV HUSKY=0

WORKDIR /build

# Every workspace manifest must be present for a frozen install of the graph.
COPY package.json bun.lock bunfig.toml ./
COPY patches/ patches/
COPY apps/admin-ui/package.json apps/admin-ui/
COPY apps/api/package.json apps/api/
COPY apps/docs/package.json apps/docs/
COPY apps/extension/package.json apps/extension/
COPY apps/main-web/package.json apps/main-web/
COPY apps/web-ui/package.json apps/web-ui/
COPY packages/shared/package.json packages/shared/

RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --filter @montara-pass/web-ui

COPY packages/shared packages/shared
COPY apps/web-ui apps/web-ui

# Vite inlines VITE_* into the bundle at build time: .env is docker-ignored and
# runtime env vars can't reach the static dist. Never pass secrets here. The
# API's origin is not one of them: it comes from API_PUBLIC_URL at runtime.
ARG VITE_APP_NAME="Montara Pass"
ARG VITE_TURNSTILE_SITE_KEY=""
ARG EDITION=cloud
ENV VITE_APP_NAME=$VITE_APP_NAME \
    VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY \
    VITE_EDITION=$EDITION

# Only the bundle is built here: lint, format and type checks belong to CI
# and development.
RUN bun run --filter @montara-pass/web-ui build

# Runs as a non-root user and listens on 3000.
FROM nginxinc/nginx-unprivileged:1.30-alpine

# The image's entrypoint renders /etc/nginx/templates/*.template into conf.d
# with the container's environment, which is how API_PUBLIC_URL gets into
# /config.js and the CSP's connect-src.
COPY apps/web-ui/deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY apps/web-ui/deploy/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /build/apps/web-ui/dist /usr/share/nginx/html

# Defined even when unset: the entrypoint's envsubst leaves an undefined
# ${API_PUBLIC_URL} in place and nginx then refuses to start.
ENV API_PUBLIC_URL=""

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1
