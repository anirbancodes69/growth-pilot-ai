# syntax=docker/dockerfile:1
#
# Production image for GrowthPilot Node services (api, agent-runtime, scheduler).
# Build from the repository root:
#   docker build -f infrastructure/docker/node-service/Dockerfile \
#     --build-arg APP=@growthpilot/api -t growthpilot/api .
# Development does not use this image: dev services run from the toolbox image
# with the source bind-mounted (docker-compose.yml). See docs/DOCKER_ARCHITECTURE.md §3.

ARG NODE_IMAGE=node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9
# What runs in production: Node and its libraries, without a shell or package
# manager (same Node version as the build image, 26.13.1).
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs26-debian13:nonroot@sha256:a84242e747fbb5aaaa0180c273b6f7130ca34b3300082192ef58eea96089eb3c

FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION=12.23.0
ENV pnpm_config_store_dir=/pnpm-store TURBO_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1
RUN npm install -g "pnpm@${PNPM_VERSION}" && npm cache clean --force
WORKDIR /repo

# Reduce the build context to the selected app and its workspace dependencies.
FROM base AS pruner
ARG APP
ARG TURBO_VERSION=2.11.13
RUN test -n "${APP}" || (echo "--build-arg APP is required" >&2; exit 1)
RUN npm install -g "turbo@${TURBO_VERSION}" && npm cache clean --force
COPY . .
RUN turbo prune "${APP}" --docker

FROM base AS build
ARG APP
# Manifests first so dependency installation is cached until they change.
COPY --from=pruner /repo/out/json/ ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked \
    pnpm exec turbo run build --filter="${APP}" \
 && pnpm --filter="${APP}" deploy --prod --legacy /out

FROM ${RUNTIME_IMAGE} AS runtime
# Compose files start other scripts of the image with `node <script>`.
ENTRYPOINT []
ENV NODE_ENV=production PATH=/nodejs/bin
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
# The image's unprivileged user.
USER 65532:65532
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 CMD ["node", "dist/healthcheck.js"]
CMD ["node", "dist/main.js"]
