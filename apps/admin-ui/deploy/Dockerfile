# syntax=docker/dockerfile:1

# The admin SPA, built with bun and served by nginx. nginx also proxies /api to
# the montara-pass API, so the UI and the API share one origin as in dev: no CORS.
#
# Build context: repository root (bun installs from the workspace lockfile)
#   docker build -f apps/admin-ui/deploy/Dockerfile -t montara-pass/admin-ui .
#   docker run -p 8080:8080 -e API_UPSTREAM=http://api:8080 montara-pass/admin
#
# API_UPSTREAM is required at runtime: nginx refuses to start without it.

# The bundle is static, so it is built once on the builder's own architecture.
FROM --platform=$BUILDPLATFORM oven/bun:1.4-alpine AS build

# No git in the build context: skip husky's prepare hook.
ENV HUSKY=0

WORKDIR /build

# Every workspace manifest must be present for a frozen install of the graph.
COPY package.json bun.lock bunfig.toml ./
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
# runtime env vars can't reach the static dist. An empty VITE_API_URL means the
# page's own origin, which nginx proxies; pass --build-arg VITE_API_URL=...
# only when the browser should call the API on another origin.
ARG VITE_APP_NAME="Montara Pass Admin"
ARG VITE_API_URL=""
ENV VITE_APP_NAME=$VITE_APP_NAME \
    VITE_API_URL=$VITE_API_URL

# Only the bundle is built here: lint, format and type checks belong to CI
# and development.
RUN bun run --filter @montara-pass/admin-ui build

# Runs as a non-root user and listens on 3001.
FROM nginxinc/nginx-unprivileged:1.30-alpine

# The image's entrypoint renders /etc/nginx/templates/*.template into conf.d
# with the container's environment, which is how API_UPSTREAM gets in. The
# entrypoint script fails the boot early when it is missing.
COPY --chmod=755 apps/admin-ui/deploy/nginx/15-check-api-upstream.sh /docker-entrypoint.d/
COPY apps/admin-ui/deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY apps/admin-ui/deploy/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /build/apps/admin-ui/dist /usr/share/nginx/html

EXPOSE 3001
