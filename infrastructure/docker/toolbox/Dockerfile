# syntax=docker/dockerfile:1
#
# GrowthPilot AI — development toolbox image.
# Runs pnpm / turbo / tsc / eslint / prettier / vitest inside Docker so the host
# never needs Node.js (docs/LOCAL_DEVELOPMENT.md). Used by `make lint`,
# `make typecheck`, `make test-unit`, `make install`, `make tools-shell`.
# Not a production image (production images: docs/DOCKER_ARCHITECTURE.md §3).

# Node 26 = current Active LTS (verified 2026-11-28). Pinned by version and digest.
FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9

# pnpm is installed with npm because corepack is no longer bundled with Node >= 25.
# Keep in sync with "packageManager" in the root package.json.
ARG PNPM_VERSION=12.23.0

# git: lets Turborepo hash inputs from the git index instead of falling back
# to slower manual hashing.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g "pnpm@${PNPM_VERSION}" \
 && npm cache clean --force \
 && mkdir -p /workspace /pnpm-store \
 && chown node:node /workspace /pnpm-store \
 # World-writable (sticky) so Linux hosts and CI runners with a UID other than
 # 1000 can use a fresh store volume (HOST_UID in docker-compose.yml, TD-04).
 && chmod 1777 /pnpm-store \
 && git config --system --add safe.directory /workspace

# HOME and the pnpm store are set through the environment so they work for any UID.
ENV HOME=/tmp \
    pnpm_config_store_dir=/pnpm-store \
    TURBO_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1 \
    NEXT_TELEMETRY_DISABLED=1

USER node

# Content-addressed pnpm store lives in a named volume (/pnpm-store) so
# dependency downloads are cached across container runs. The repository is
# bind-mounted at /workspace; node_modules is written into the bind mount so
# editors on the host can resolve types.

WORKDIR /workspace

CMD ["sh"]
