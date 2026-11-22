# syntax=docker/dockerfile:1

# The Go API and its migrate binary. It owns its own origin (e.g.
# api.example.com): the web app and the admin panel are images of their own
# (apps/web-ui/deploy, apps/admin-ui/deploy) whose bundles call it
# cross-origin.
#
# Build context: apps/api (it is its own Go module; apps/api/.dockerignore)
#   docker build -f apps/api/deploy/Dockerfile -t montara-pass/api apps/api
#   docker build -f apps/api/deploy/Dockerfile --build-arg EDITION=community -t montara-pass/api-community apps/api
#
# EDITION is baked into the binaries: cloud (Cloud Edition, the default) or
# community (Community Edition: one self-hosted user, no sign-up and no
# sharing). The web-ui image must be built with the same EDITION.

# The build stage runs on the builder's own architecture and cross-compiles,
# so a multi-platform image needs no emulation.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
WORKDIR /src

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY . .
ARG TARGETOS TARGETARCH
# APP_VERSION is the release tag (set by release.yml), reported by /health.
ARG APP_VERSION=dev
ARG EDITION=cloud
# The migrations are embedded in both binaries, so no SQL files ship separately.
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath \
    -ldflags="-s -w -X montara-pass/api/internal/app.Version=${APP_VERSION} -X montara-pass/api/internal/config.Edition=${EDITION}" \
    -o /out/ ./cmd/api ./cmd/migrate

# Static image with CA certificates (Resend, Google, Sentry are HTTPS) and
# tzdata, no shell, running as nonroot. With no shell there is no wget either:
# the image carries no HEALTHCHECK, and the compose stack checks nothing.
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app

COPY --from=build /out/api /out/migrate ./

# cmd/api reads these as its flag defaults. They are environment variables
# rather than CMD flags on purpose: a flag would silently beat a runtime
# `-e PORT=...`. DB_DSN and APP_SECRET must be supplied at runtime.
ENV ENV=production \
    PORT=8080

EXPOSE 8080
ENTRYPOINT ["/app/api"]
