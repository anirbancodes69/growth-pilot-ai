# GrowthPilot AI — Docker Architecture

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Status:** infra IMPLEMENTED + VERIFIED; app services DOCUMENTED · **Authoritative for:** services, images, Compose environments, networks, volumes

Related: [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) · [CONTAINER_SECURITY.md](CONTAINER_SECURITY.md) · [DEPLOYMENT.md](DEPLOYMENT.md) · [TESTING_STRATEGY.md](TESTING_STRATEGY.md) · [ADR-0010](decisions/0010-docker-first-single-host-first.md)

## 0. Current status (be precise)

| Item | Status |
|---|---|
| `docker-compose.yml` with `postgres` (pgvector), `redis`, `mailpit` | **VERIFIED** 2026-11-28: services healthy; pgvector 0.8.1 works; network logins require SCRAM password; data persists across `down`/`up` |
| `docker-compose.test.yml` with `postgres-test`, `redis-test`, `mailpit-test` (tmpfs, no host ports) | **VERIFIED** 2026-11-28: starts healthy, pgvector present, tears down cleanly |
| `Makefile` infrastructure targets (`up`, `down`, `ps`, `logs`, `shell`, `psql`, `redis-cli`, `config`, `clean`) | **IMPLEMENTED**; `config`, `up`, `ps`, `down` VERIFIED |
| `toolbox` service (profile `tools`; Node 26.13.1, pnpm 12.23.0, git; non-root) + `make install/lint/format/typecheck/test-unit/tools-shell` | **VERIFIED** 2026-11-29 (GP-1.01): runs as UID 1000, `cap_drop: ALL`; lint/typecheck/unit tests pass from a fresh clone with no host Node |
| Dev services `deps`, `api`, `agent-runtime`, `scheduler` (hot reload, health checks, non-root, `cap_drop: ALL`) | **VERIFIED** 2026-11-29 (GP-1.02): healthy via `make up`; API 503 while Redis is down; reload on app and package edits; clean SIGTERM exit |
| `agent-runtime` executing tasks, with the worker database role | **VERIFIED** 2026-11-29 (GP-1.16): runs, retries, pauses for approval, survives `docker compose kill` and restart mid-task |
| Dev service `migrate` + least-privilege app role | **VERIFIED** 2026-11-29 (GP-1.06): runs before apps; apps connect as `growthpilot_app`; readiness includes migrations |
| Dev service `web` (Next.js, hot reload, `edge` network only) | **VERIFIED** 2026-11-29 (GP-1.03): healthy; cannot resolve `postgres`/`redis`; shows API status; reloads on edit |
| `web` production image + `make test-e2e` (`api-e2e`, `web-e2e`, `e2e-runner`) | **VERIFIED** 2026-11-29: 3 Playwright tests pass against production images on the offline test network |
| Production images `api`, `agent-runtime`, `scheduler` (`make images`) | **VERIFIED** 2026-11-29: healthy with read-only rootfs, UID 1000, no dev dependencies or npm. Not deployed |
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
| `migrate` | dev: toolbox image; e2e/prod: `api` image, `dist/cli/migrate.js` | ✓ (one-off) | ✓ (`migrate-e2e`) | ✓ (one-off) | backend | Bootstraps roles (admin), migrates as `growthpilot_owner` |
| `api` | `growthpilot/api` | ✓ | ✓ | ✓ | edge, backend | NestJS; `/health/live`, `/health/ready` |
| `web` | `growthpilot/web` | ✓ | e2e | ✓ | edge | Next.js; talks to `api` |
| `agent-runtime` | `growthpilot/agent-runtime` | ✓ | ✓ | ✓ (N replicas) | backend, egress, inspector | Graceful shutdown drains jobs |
| `scheduler` | `growthpilot/scheduler` | ✓ | ✓ | ✓ (1 active) | backend | Leader-locked; connects as the worker and system database roles |
| `web-inspector` | `growthpilot/web-inspector` (Playwright base) | ✓ (P2) | ✓ (P2) | ✓ | inspector, egress | No backend route |
| `toolbox` | `growthpilot/toolbox:dev` (`infrastructure/docker/toolbox`) | profile `tools` | CI (GP-1.05) | — | default | pnpm/turbo/tsc/eslint/vitest on demand; repo bind-mounted at `/workspace`, pnpm store in `pnpm-store` volume |
| `test-runner` | toolbox image | — | profile `runner` | — | test (internal) | Runs `vitest run`; repo bind-mounted; dependencies installed beforehand by `make test` |
| `api-e2e`, `runtime-e2e`, `web-e2e`, `e2e-runner` | production images; Playwright image | — | profile `e2e` | — | test (internal) | `make test-e2e`; browser image version matches `@playwright/test` |
| `gitleaks`, `actionlint` | pinned upstream images | profile `tools` | CI | — | none | `make secrets-scan`, `make ci-lint`; repo mounted read-only |
| `proxy` | Caddy (pinned) | — | — | ✓ | edge | TLS termination (Let's Encrypt) |
| `otel-collector`, `jaeger` | `otel/opentelemetry-collector:0.140.0`, `jaegertracing/jaeger:2.12.0` | profile `observability` (`make observability`) | — | Backend chosen at deploy (OD-014) | backend | Optional; traces in memory; Jaeger UI on `127.0.0.1:16686`, unauthenticated |

## 3. Image design (application services)

**Production:** one parameterised multi-stage Dockerfile for all Node services,
[`infrastructure/docker/node-service/Dockerfile`](../infrastructure/docker/node-service/Dockerfile)
(`--build-arg APP=@growthpilot/<service>`), instead of one near-identical file per service.
Stages: `base` (pinned Node + pnpm) → `pruner` (`turbo prune --docker`) → `build` (frozen install with
cache mount, `turbo run build`, `pnpm deploy --prod`) → `runtime` (digest-pinned Node slim; only
`dist` and production `node_modules`; npm/yarn removed; `USER node`; `HEALTHCHECK` runs
`dist/healthcheck.js`). `web` has its own Dockerfile (GP-1.03). `make images` builds them.

**Development:** no per-service dev image. Dev services run from the `toolbox` image with the
repository bind-mounted; the one-off `deps` service installs dependencies first; services run TypeScript
source with `node --watch` and the SWC loader (needed for NestJS decorator metadata). Workspace
packages expose `src` under the `development` export condition and `dist` otherwise. The web
development server runs with `--webpack`, which can resolve those sources; production builds use
Turbopack and the compiled files.

Health: `api` checks its own `/health/ready`; background processes refresh `/tmp/heartbeat` only while
PostgreSQL and Redis respond, and the health check tests its age.

Standards: pinned base image versions, `--frozen-lockfile`, BuildKit cache mounts, no secrets in build
args, pnpm cache mounts with `sharing=locked` (parallel builds sharing the store hung once without it),
non-root runtime user, Compose `init: true` for signal handling, explicit `HEALTHCHECK`, no dev
dependencies at runtime. Distroless runtime is an option evaluated in GP-1.24.

## 4. Compose environments

### 4.1 Development — `docker-compose.yml`

- Project name `growthpilot`. Networks: `edge` (web, api) and `backend` (api, workers, data stores);
  Phase 2 adds `inspector` (internal) and `egress`.
- Host ports bound to **127.0.0.1** only. Defaults allow `docker compose up --build -d` from a fresh
  clone without `.env`.
- App services bind-mount the source (`./:/workspace`), run watch mode, and use `depends_on` with
  `service_completed_successfully` (`deps`; `migrate` from GP-1.06) and `service_healthy`.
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
- `make test-e2e` runs Playwright against the production images. The runner shares the web
  container’s network namespace, so the browser opens the console as `http://localhost:3000`, a secure
  context in which the production `Secure` cookies work.
- `make test-chaos` uses the same images and a `chaos-driver` service; the failures are injected from
  the host ([TESTING_STRATEGY.md](TESTING_STRATEGY.md) §8).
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
