---
title: "The API image is distroless like tera-router-provider's, so Docker does not health-check it"
author: Masb0ymas
date: 2026-11-20
branch: dev
cost: { minutes: 2, tokens: 13072 }
id: l-629ef2b4
scope: repo
status: active
src: agent
touches:
  - ".dockerignore"
  - ".github/workflows/react-doctor.yml"
  - ".github/workflows/release.yml"
  - ".github/workflows/security-audit.yml"
  - ".oxlintrc.json"
  - PRODUCT.md
  - README.md
  - apps/admin-ui/.env.example
  - apps/admin-ui/DESIGN.md
  - apps/admin-ui/components.json
---

## Decided
- The user asked for the API image to match tera-router-provider's: a distroless static nonroot runtime (CA certificates and tzdata included, no shell), both binaries from one go build (Nov 20).
- With no shell there is no wget, so the image has no HEALTHCHECK and the compose stack checks nothing for the API, as in tera. The UIs only wait for the API to start.

## Tried and ruled out
- Keeping alpine just for a wget healthcheck: dropped to match the reference image.

## Watch out
- A compose or image healthcheck that calls wget or curl fails on this image. Watch GET /api/health (503 when the database is down) from outside, or add a health mode to the binary if Docker must check it.
- Migrations still run from the same image: --entrypoint /app/migrate.

In the code:
- apps/api/deploy/Dockerfile (gcr.io/distroless/static-debian12:nonroot, uid 65532), apps/api/.dockerignore
- deploy/docker-compose.yml api service (no healthcheck)
