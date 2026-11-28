# GrowthPilot AI — Docker Architecture

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-29 · **Status:** infra IMPLEMENTED + VERIFIED; app services DOCUMENTED · **Authoritative for:** services, images, Compose environments, networks, volumes

Related: [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) · [CONTAINER_SECURITY.md](CONTAINER_SECURITY.md) · [DEPLOYMENT.md](DEPLOYMENT.md) · [TESTING_STRATEGY.md](TESTING_STRATEGY.md) · [ADR-0010](decisions/0010-docker-first-single-host-first.md)

## 0. Current status (be precise)

| Item | Status |
|---|---|
| `docker-compose.yml` with `postgres` (pgvector), `redis`, `mailpit` | **VERIFIED** 2026-11-28: services healthy; pgvector 0.8.1 works; network logins require SCRAM password; data persists across `down`/`up` |
| `docker-compose.test.yml` with `postgres-test`, `redis-test`, `mailpit-test` (tmpfs, no host ports) | **VERIFIED** 2026-11-28: starts healthy, pgvector present, tears down cleanly |
| `Makefile` infrastructure targets (`up`, `down`, `ps`, `logs`, `shell`, `psql`, `redis-cli`, `config`, `clean`) | **IMPLEMENTED**; `config`, `up`, `ps`, `down` VERIFIED |
| `toolbox` service (profile `tools`; Node 26.13.1, pnpm 12.23.0, git; non-root) + `make install/lint/format/typecheck/test-unit/tools-shell` | **VERIFIED** 2026-11-29 (GP-1.01): runs as UID 1000, `cap_drop: ALL`; lint/typecheck/unit tests pass from a fresh clone with no host Node |
| Application images (`web`, `api`, `agent-runtime`, `scheduler`), Dockerfiles | **DOCUMENTED** (§3), built in GP-1.02 |
| `docker-compose.prod.yml` | **DOCUMENTED** (§6), created in GP-1.24 when there are images to deploy |
| `web-inspector` | **DOCUMENTED**, Phase 2 |

## 1. Host requirements

Docker Engine or Docker Desktop, Docker Compose v2, Git, an editor, Claude Code (for development).
No Node.js, pnpm, PostgreSQL or Redis on the host — all run in containers.

## 2. Services

| Service | Image | Dev | Test | Prod | Networks | Notes |
|---|---|:-:|:-:|:-:|---|---|
| `postgres` | `pgvector/pgvector:0.8.1-pg17` | ✓ | ✓ (`postgres-test`) | ✓ (or RDS) | backend | Named volume `postgres-data` |
| `redis` | `redis:7.4.6-alpine` | ✓ | ✓ | ✓ | backend | AOF on; `noeviction` (BullMQ requirement) |
| `mailpit` | `axllent/mailpit:v1.27` | ✓ | ✓ | — | backend | Never in production |
| `migrate` | app image (`api` build, `migrate` command) | ✓ (one-off) | ✓ | ✓ (one-off) | backend | Runs as `growthpilot_owner` |
| `api` | `growthpilot/api` | ✓ | ✓ | ✓ | edge, backend | NestJS; `/health/live`, `/health/ready` |
| `web` | `growthpilot/web` | ✓ | e2e | ✓ | edge | Next.js; talks to `api` |
| `agent-runtime` | `growthpilot/agent-runtime` | ✓ | ✓ | ✓ (N replicas) | backend, egress, inspector | Graceful shutdown drains jobs |
| `scheduler` | `growthpilot/scheduler` | ✓ | ✓ | ✓ (1 active) | backend | Leader-locked |
| `web-inspector` | `growthpilot/web-inspector` (Playwright base) | ✓ (P2) | ✓ (P2) | ✓ | inspector, egress | No backend route |
| `toolbox` | `growthpilot/toolbox:dev` (`infrastructure/docker/toolbox`) | profile `tools` | CI (GP-1.05) | — | default | pnpm/turbo/tsc/eslint/vitest on demand; repo bind-mounted at `/workspace`, pnpm store in `pnpm-store` volume |
| `test-runner` | toolbox image | — | profile `runner` | — | test (internal) | Runs `vitest run`; repo bind-mounted; dependencies installed beforehand by `make test` |
| `gitleaks`, `actionlint` | pinned upstream images | profile `tools` | CI | — | none | `make secrets-scan`, `make ci-lint`; repo mounted read-only |
| `proxy` | Caddy (pinned) | — | — | ✓ | edge | TLS termination (Let's Encrypt) |
| `otel-collector`, `jaeger` | pinned upstream images | profile `observability` | — | Phase 5+ decision | backend | Optional ([OBSERVABILITY.md](OBSERVABILITY.md)) |

## 3. Image design (application services, GP-1.02)

One multi-stage Dockerfile per runnable app in `infrastructure/docker/<service>/Dockerfile` using
`turbo prune` to build a minimal workspace subset:

```dockerfile
# syntax=docker/dockerfile:1
ARG NODE_VERSION=26.13.1           # current LTS (ADR-0017); pin digest too
FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION=12.23.0
RUN npm install -g pnpm@${PNPM_VERSION}   # no corepack in Node >= 25; keep in sync with "packageManager"

FROM base AS pruner                # turbo prune --docker <app>
FROM base AS deps                  # pnpm fetch + install --frozen-lockfile (cache mounts)
FROM deps AS dev                   # dev target: full deps, source mounted, watch mode, runs as node
FROM deps AS build                 # pnpm turbo build --filter=<app>; pnpm deploy --prod
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node                          # non-root (uid 1000)
STOPSIGNAL SIGTERM
HEALTHCHECK CMD ["node", "dist/healthcheck.js"]
CMD ["node", "dist/main.js"]
```

Standards: pinned base image versions (and digests in production), `--frozen-lockfile`, BuildKit
cache mounts, no secrets in build args, non-root runtime user, `tini`/Node's `--init`-equivalent
signal handling via Compose `init: true`, explicit `HEALTHCHECK`, minimal runtime (no compilers,
no dev deps). Distroless runtime is an option evaluated in GP-1.24 (trade-off: harder debugging).

## 4. Compose environments

### 4.1 Development — `docker-compose.yml`

- Project name `growthpilot`. Single `backend` network now; Phase 1 adds `edge`; Phase 2 adds
  `inspector` (internal) and `egress`.
- Host ports bound to **127.0.0.1** only. Defaults allow `docker compose up --build -d` from a fresh
  clone without `.env`.
- App services (Phase 1) use the `dev` build target, bind-mount source (`./:/workspace` with
  `node_modules` in a named volume to avoid host/container ABI mismatch), run watch mode (Nest
  `--watch`, Next dev server, `tsx watch` for workers), and `depends_on` with
  `condition: service_healthy` / `service_completed_successfully` (for `migrate`).
- Named volumes: `postgres-data`, `redis-data`, `pnpm-store` (content-addressed pnpm cache, GP-1.01).
- `node_modules` is installed **into the bind mount** (not a volume) so editors on the host resolve
  types; it contains Linux binaries and is git-ignored. Only containers execute it.

### 4.2 Test — `docker-compose.test.yml`

- Separate project `growthpilot-test`; the `test` network is **internal** (no internet); **no host
  ports**; tmpfs database; `fsync=off` for speed; fixed test credentials that exist nowhere else.
- `make test` installs dependencies in the toolbox, runs `test-runner` (which starts the services and
  waits for health), then tears the stack down and returns the runner's exit code.
- External integrations are replaced by fakes (`INTEGRATIONS_MODE=fake`, `LLM_PROVIDER=fake`) once
  those ports exist (GP-1.12, GP-2.02).
- Linux hosts and CI: the Makefile passes `HOST_UID`/`HOST_GID` so containers write the checkout as the caller.

### 4.3 Production — `docker-compose.prod.yml` (GP-1.24 / Phase 6)

See §6 and [DEPLOYMENT.md](DEPLOYMENT.md).

## 5. Networking (target)

```
edge      : proxy ↔ web ↔ api
backend   : api, agent-runtime, scheduler, migrate ↔ postgres, redis   (internal: true in prod)
inspector : agent-runtime ↔ web-inspector                              (internal: true)
egress    : agent-runtime, web-inspector → internet
```

`web-inspector` is attached to `inspector` + `egress` only — it cannot resolve or reach `postgres`
or `redis`. In production, host firewall/security group exposes only 80/443 (proxy) and SSH (restricted, or SSM Session Manager instead).

## 6. Production configuration (design)

- Images pulled from a registry (ECR) by immutable tag (git SHA); no build on the server; no source mounts.
- `restart: unless-stopped`; health checks on every service; `deploy.resources.limits` (CPU/memory) per service.
- Secrets injected at deploy time from AWS Secrets Manager into Docker secrets files / env (never in the Compose file or image).
- `read_only: true` root filesystems with `tmpfs` for `/tmp` where the app allows; `cap_drop: [ALL]`; `security_opt: [no-new-privileges:true]`.
- PostgreSQL/Redis never published to the host; backend network `internal: true`.
- Logs: JSON to stdout → Docker `awslogs` driver (CloudWatch) or local rotation (`max-size`, `max-file`).
- Graceful shutdown: `stop_grace_period` ≥ longest checkpoint interval (e.g. 60 s for agent-runtime).

## 7. Volumes & data safety

| Volume | Contents | Deleted by |
|---|---|---|
| `postgres-data` | All local data | **Only** `make clean` (asks for confirmation) or explicit `docker compose down -v` |
| `redis-data` | Queue state (reconstructible from PostgreSQL) | Same |
| test tmpfs | Ephemeral | Container stop |

`make down` never deletes volumes.
