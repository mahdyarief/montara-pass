# syntax=docker/dockerfile:1

# The web app: the Vite build, served by nginx, which also proxies /api to the
# API image (apps/api/deploy). The browser sees one origin for both, as with the
# dev server's proxy, so the session cookie, the CSRF check, passkeys and the
# links in auth emails all keep working without CORS.
#
# Build context: repository root (pnpm installs from the workspace lockfile)
#   docker build -f apps/web-ui/deploy/Dockerfile -t montara-pass/web-ui .
#   docker build -f apps/web-ui/deploy/Dockerfile --build-arg EDITION=community -t montara-pass/web-ui-community .
#   docker run -p 8080:8080 -e API_UPSTREAM=http://api:8080 montara-pass/web-ui
#
# EDITION must match the API image's. API_UPSTREAM is required at runtime:
# nginx refuses to start without it.

# The bundle is static, so it is built once on the builder's own architecture.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build

ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# No git in the build context: skip husky's prepare hook.
ENV HUSKY=0

WORKDIR /build

# The workspace manifest and lockfile must be present before install so pnpm
# resolves the frozen workspace graph.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web-ui/package.json apps/web-ui/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    corepack enable && pnpm install --frozen-lockfile --filter @montara-pass/web-ui...

COPY apps/web-ui apps/web-ui
COPY packages/shared packages/shared

# Vite inlines VITE_* into the bundle at build time: .env is docker-ignored and
# runtime env vars can't reach the static dist. Never pass secrets here. An
# empty VITE_API_URL means the page's own origin, which nginx proxies.
ARG VITE_APP_NAME="Montara Pass"
ARG VITE_API_URL=""
ARG VITE_TURNSTILE_SITE_KEY=""
ARG EDITION=cloud
ENV VITE_APP_NAME=$VITE_APP_NAME \
    VITE_API_URL=$VITE_API_URL \
    VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY \
    VITE_EDITION=$EDITION

# `exec` bypasses the package.json lifecycle: image builds only bundle; lint,
# format and type checks belong to CI and development.
RUN pnpm --filter @montara-pass/web-ui exec vite build

# Runs as a non-root user and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.30-alpine

# The image's entrypoint renders /etc/nginx/templates/*.template into conf.d
# with the container's environment, which is how API_UPSTREAM gets in. The
# entrypoint script fails the boot early when it is missing.
COPY --chmod=755 apps/web-ui/deploy/nginx/15-check-api-upstream.sh /docker-entrypoint.d/
COPY apps/web-ui/deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY apps/web-ui/deploy/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /build/apps/web-ui/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:8080/ || exit 1
