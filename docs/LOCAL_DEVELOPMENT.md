# GrowthPilot AI — Local Development

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Authoritative for:** developer workflow on a local machine

Related: [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) · [TESTING_STRATEGY.md](TESTING_STRATEGY.md) · [GIT_WORKFLOW.md](GIT_WORKFLOW.md) · [runbooks/local-environment-troubleshooting.md](runbooks/local-environment-troubleshooting.md)

## 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Docker Desktop / Engine | Recent stable (verified with Docker 29.0.1) | `docker --version` |
| Docker Compose | v2 (verified with v2.40.3) | `docker compose version` |
| Git | any recent | `git --version` |
| Claude Code + editor | — | — |

Nothing else. Do **not** install Node, pnpm, PostgreSQL or Redis on the host for this project.

## 2. First run (works today — VERIFIED 2026-11-28)

```sh
git clone https://github.com/anirbancodes69/growth-pilot-ai.git
cd growth-pilot-ai
docker compose up --build -d      # or: make up   (waits for health checks)
make ps                           # postgres, redis, mailpit → healthy
```

Optional: `cp .env.example .env` to override ports or credentials (local-only values).

| Service | Address (host) | Credentials (dev only) |
|---|---|---|
| PostgreSQL | `127.0.0.1:5432`, db `growthpilot` | `growthpilot` / `growthpilot_local_dev_only` |
| Redis | `127.0.0.1:6379` | none (dev) |
| Mailpit UI | http://127.0.0.1:8025 | — |
| Mailpit SMTP | `127.0.0.1:1025` | any |

From Phase 1 the same command additionally starts `migrate`, `api` (http://127.0.0.1:3001),
`web` (http://127.0.0.1:3000), `agent-runtime` and `scheduler`.

## 3. Command reference

| Command | Effect | Destructive? |
|---|---|---|
| `make help` | List targets | no |
| `make up` | Build/start everything, wait for health | no |
| `make down` | Stop and remove containers; **keeps data volumes** | no |
| `make build` | Rebuild/pull images | no |
| `make restart [SERVICE=x]` | Restart all or one service | no |
| `make logs [SERVICE=x]` | Follow logs | no |
| `make ps` | Status + health | no |
| `make shell [SERVICE=x]` | `sh` inside a container (default `postgres`) | no |
| `make psql` / `make redis-cli` | DB / Redis consoles | no (but you can modify data) |
| `make config` | Validate both Compose files | no |
| `make test-infra-up` / `make test-infra-down` | Start/stop isolated test infra (ephemeral) | test data only |
| `make migrate` | Apply migrations — *Phase 1 (GP-1.06)* | modifies schema |
| `make seed` | Seed dev data — *Phase 1 (GP-1.09)* | adds data |
| `make test` | Run tests in Docker — *Phase 1 (GP-1.05)* | no |
| `make lint` / `make typecheck` | Static checks in Docker — *Phase 1 (GP-1.01)* | no |
| `make clean` | **DESTRUCTIVE**: removes containers **and volumes** (all local DB/Redis data). Prompts for the word `delete` | **YES** |

Phase 1 targets currently print which task implements them and exit with status 2; they never report false success.

## 4. Daily workflow (from Phase 1)

1. `git switch develop && git pull` → `git switch -c feature/GP-1.xx-short-name`.
2. `make up`; edit code on the host — containers hot-reload via bind mounts.
3. Run `make lint typecheck test` before pushing.
4. Update docs in the same branch; open PR to `develop` ([GIT_WORKFLOW.md](GIT_WORKFLOW.md)).

Running one-off package commands (Phase 1+): `docker compose run --rm api pnpm <cmd>` — or
`make shell SERVICE=api`. Adding a dependency is a reviewed change (lockfile diff in PR).

## 5. Working with real providers locally

Default local mode uses fake LLM and integration adapters. To run a real agent execution, put
`ANTHROPIC_API_KEY` in `.env` (never commit), set a small tenant budget, and keep
`EXTERNAL_COMMUNICATION_ENABLED=false`. Mail always goes to Mailpit in dev.

## 6. Resetting

- Restart cleanly, keep data: `make down && make up`.
- Wipe everything local: `make clean` (confirmation required), then `make up` (and `make migrate seed` from Phase 1).
