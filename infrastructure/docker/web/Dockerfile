# syntax=docker/dockerfile:1
#
# Production image for the Next.js web UI. Build from the repository root:
#   docker build -f infrastructure/docker/web/Dockerfile -t growthpilot/web .
# See docs/DOCKER_ARCHITECTURE.md §3.

ARG NODE_IMAGE=node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9
# What runs in production: Node and its libraries, without a shell or package
# manager (same Node version as the build image, 26.13.1).
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs26-debian13:nonroot@sha256:a84242e747fbb5aaaa0180c273b6f7130ca34b3300082192ef58eea96089eb3c

FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION=12.23.0
ENV pnpm_config_store_dir=/pnpm-store TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1
RUN npm install -g "pnpm@${PNPM_VERSION}" && npm cache clean --force
WORKDIR /repo

FROM base AS pruner
ARG TURBO_VERSION=2.11.13
RUN npm install -g "turbo@${TURBO_VERSION}" && npm cache clean --force
COPY . .
RUN turbo prune @growthpilot/web --docker

FROM base AS build
COPY --from=pruner /repo/out/json/ ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ ./
RUN pnpm exec turbo run build --filter=@growthpilot/web

FROM ${RUNTIME_IMAGE} AS runtime
# Compose files start other scripts of the image with `node <script>`.
ENTRYPOINT []
ENV NODE_ENV=production PATH=/nodejs/bin NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# The image's unprivileged user.
USER 65532:65532
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]
