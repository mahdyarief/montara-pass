# syntax=docker/dockerfile:1

# The Go API and its migrate binary. It answers only under /api: the web app
# and the admin panel are images of their own (apps/web-ui/deploy,
# apps/admin-ui/deploy), whose nginx proxies /api here.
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

WORKDIR /build

COPY go.mod go.sum ./

RUN --mount=type=cache,id=go-mod,target=/go/pkg/mod go mod download

COPY . .

# APP_VERSION is baked into the binary and reported by /api/health; the release
# workflow passes the git tag (e.g. v1.2.3).
ARG APP_VERSION=dev
ARG EDITION=cloud
ARG TARGETOS TARGETARCH

# The migrations are embedded in both binaries, so no SQL files ship separately.
RUN --mount=type=cache,id=go-mod,target=/go/pkg/mod \
    --mount=type=cache,id=go-build,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath \
    -ldflags="-s -w -X montara-pass/api/internal/app.Version=${APP_VERSION} -X montara-pass/api/internal/config.Edition=${EDITION}" \
    -o /build/out/api ./cmd/api \
 && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath \
    -ldflags="-s -w -X montara-pass/api/internal/config.Edition=${EDITION}" \
    -o /build/out/migrate ./cmd/migrate

FROM alpine:3.22

# ca-certificates: outbound calls to Resend, Google and Sentry are HTTPS.
# tzdata: timestamps in logs follow the configured timezone.
# wget (busybox) answers the compose healthcheck.
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S montara && adduser -S montara -G montara

WORKDIR /app

COPY --from=build /build/out/api ./api
COPY --from=build /build/out/migrate ./migrate

# cmd/api reads these as its flag defaults. They are environment variables
# rather than CMD flags on purpose: a flag would silently beat a runtime
# `-e PORT=...`. DB_DSN and APP_SECRET must be supplied at runtime.
ENV ENV=production \
    PORT=8080

USER montara

EXPOSE 8080

HEALTHCHECK --interval=5m --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["./api"]
