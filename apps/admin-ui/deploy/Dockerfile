# syntax=docker/dockerfile:1

# The admin SPA, built with pnpm and served by nginx. nginx also proxies /api to
# the montara-pass API, so the UI and the API share one origin as in dev: no CORS.
#
# Build context: repository root (pnpm installs from the workspace lockfile)
#   docker build -f apps/admin-ui/deploy/Dockerfile -t montara-pass/admin-ui .
#   docker run -p 8080:8080 -e API_UPSTREAM=http://api:8080 montara-pass/admin
#
# API_UPSTREAM is required at runtime: nginx refuses to start without it.

# The bundle is static, so it is built once on the builder's own architecture.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build

ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH

WORKDIR /build

# The workspace manifest and lockfile must be present before install so pnpm
# resolves the frozen workspace graph.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/admin-ui/package.json apps/admin-ui/package.json

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    corepack enable && pnpm install --frozen-lockfile --filter @montara-pass/admin-ui

COPY apps/admin-ui apps/admin-ui

# Vite inlines VITE_* into the bundle at build time: .env is docker-ignored and
# runtime env vars can't reach the static dist. An empty VITE_API_URL means the
# page's own origin, which nginx proxies; pass --build-arg VITE_API_URL=...
# only when the browser should call the API on another origin.
ARG VITE_APP_NAME="Montara Pass Admin"
ARG VITE_API_URL=""
ENV VITE_APP_NAME=$VITE_APP_NAME \
    VITE_API_URL=$VITE_API_URL

# `exec` bypasses the package.json lifecycle: image builds only bundle; lint,
# format and type checks belong to CI and development.
RUN pnpm --filter @montara-pass/admin-ui exec vite build

# Runs as a non-root user and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.30-alpine

# The image's entrypoint renders /etc/nginx/templates/*.template into conf.d
# with the container's environment, which is how API_UPSTREAM gets in. The
# entrypoint script fails the boot early when it is missing.
COPY --chmod=755 apps/admin-ui/deploy/nginx/15-check-api-upstream.sh /docker-entrypoint.d/
COPY apps/admin-ui/deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /build/apps/admin-ui/dist /usr/share/nginx/html

EXPOSE 8080
