# syntax=docker/dockerfile:1
#
# Production image for GrowthPilot Node services (api, agent-runtime, scheduler).
# Build from the repository root:
#   docker build -f infrastructure/docker/node-service/Dockerfile \
#     --build-arg APP=@growthpilot/api -t growthpilot/api .
# Development does not use this image: dev services run from the toolbox image
# with the source bind-mounted (docker-compose.yml). See docs/DOCKER_ARCHITECTURE.md §3.

ARG NODE_IMAGE=node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9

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

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
# The package managers are not needed at runtime.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn* \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
USER node
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 CMD ["node", "dist/healthcheck.js"]
CMD ["node", "dist/main.js"]
