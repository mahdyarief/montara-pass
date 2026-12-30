# syntax=docker/dockerfile:1

# The admin SPA, built with bun and served by nginx as a static site. The API
# lives on its own origin, which the bundle calls cross-origin —
# API_PUBLIC_URL is read at container start, and the API's
# CORS_ALLOWED_ORIGINS must list this app's origin.
#
# Build context: repository root (bun installs from the workspace lockfile)
#   docker build -f apps/admin-ui/deploy/Dockerfile -t montara-pass/admin-ui .
#   docker run -p 8080:3001 -e API_PUBLIC_URL=https://api.example.com montara-pass/admin-ui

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
    bun install --frozen-lockfile --filter @montara-pass/admin-ui

# admin-ui imports @montara-pass/shared from the workspace.
COPY packages/shared packages/shared
COPY apps/admin-ui apps/admin-ui

# Vite inlines VITE_* into the bundle at build time: .env is docker-ignored and
# runtime env vars can't reach the static dist. The API's origin is not one
# of them: it comes from API_PUBLIC_URL at runtime.
ARG VITE_APP_NAME="Montara Pass Admin"
ENV VITE_APP_NAME=$VITE_APP_NAME

# Only the bundle is built here: lint, format and type checks belong to CI
# and development.
RUN bun run --filter @montara-pass/admin-ui build

# Runs as a non-root user and listens on 3001.
FROM nginxinc/nginx-unprivileged:1.30-alpine

# The image's entrypoint renders /etc/nginx/templates/*.template into conf.d
# with the container's environment, which is how API_PUBLIC_URL gets into
# /config.js and the CSP's connect-src.
COPY apps/admin-ui/deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY apps/admin-ui/deploy/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /build/apps/admin-ui/dist /usr/share/nginx/html

# Defined even when unset: the entrypoint's envsubst leaves an undefined
# ${API_PUBLIC_URL} in place and nginx then refuses to start.
ENV API_PUBLIC_URL=""

EXPOSE 3001
