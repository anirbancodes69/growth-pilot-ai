# GrowthPilot AI — Local Development

**Doc version:** 0.1.3 · **Last reviewed:** 2026-12-01 · **Authoritative for:** developer workflow on a local machine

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
| PostgreSQL | `127.0.0.1:5432`, db `growthpilot` | admin `growthpilot` / `growthpilot_local_dev_only`; apps use `growthpilot_app` (`DB_*_PASSWORD` in `.env.example`) |
| Redis | `127.0.0.1:6379` | none (dev) |
| Mailpit UI | http://127.0.0.1:8025 | — |
| Mailpit SMTP | `127.0.0.1:1025` | any |
| Web UI | http://127.0.0.1:3000 | — |
| API health | http://127.0.0.1:3001/health/ready | — |

The same command runs the one-off `deps` service (installs dependencies; shows `Exited (0)`), then
`web` (http://127.0.0.1:3000), `api` (http://127.0.0.1:3001), `agent-runtime` and `scheduler` with hot reload. In watch mode a service
with invalid configuration logs the failing variables and waits for a file change; its health check fails.

### Use the console (GP-1.22)

Open http://127.0.0.1:3000, choose *Sign in* (or create an account), and create a workspace if asked.
`make seed` creates `owner@growthpilot.test` with a workspace. Under **Runs**, start a diagnostic run;
tick *Ask for an approval* to see it wait, decide it under **Approvals**, then open a task and one of
its attempts to see steps, tool calls, policy decisions, tokens and cost. **Dead letters**, **Agents**
and **Monitoring** cover the rest. Use the same host name throughout: `127.0.0.1` and `localhost`
keep separate sign-ins.

### Try sign-in (GP-1.08)

```sh
curl -s -X POST http://127.0.0.1:3001/api/v1/auth/register \
  -H 'content-type: application/json' -d '{"email":"you@example.test","password":"a long local password"}'
curl -s -c cookies.txt -X POST http://127.0.0.1:3001/api/v1/auth/login \
  -H 'content-type: application/json' -d '{"email":"you@example.test","password":"a long local password"}'
curl -s -b cookies.txt http://127.0.0.1:3001/api/v1/auth/me
```

Delete `cookies.txt` afterwards; it holds a live session token.

### Run the diagnostic agent (GP-1.16)

Signed in as above and with a tenant (`make seed` creates one for `owner@growthpilot.test`):

```sh
curl -s -c cookies.txt -X POST http://127.0.0.1:3001/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"owner@growthpilot.test","password":"growthpilot-local-dev"}'
CSRF=$(awk '$6=="gp_csrf"{print $7}' cookies.txt)
curl -s -b cookies.txt -X POST http://127.0.0.1:3001/api/v1/workflow-runs \
  -H 'content-type: application/json' -H "x-csrf-token: $CSRF" -H "idempotency-key: demo-$(date +%s)" \
  -d '{"kind":"diagnostic_run","input":{"message":"hello","steps":2},"budgetMicros":"1000000"}'
curl -s -b cookies.txt http://127.0.0.1:3001/api/v1/tasks
```

Input options: `fail` (`once`, `always`, `refuse`), `delayMs`, `toolFailures` (0–3),
`requestApproval`, `followUps`, `delegations`. No model or API key
is used.

### Growth pipeline (GP-2.18, GP-2.19)

Records are created through the API; the console shows them under **Conversations**, where claims
are confirmed or rejected (GP-2.21). Signed-in members use the API under `/api/v1`: `campaigns`,
`prospects`, `conversations`, `conversations/{id}/messages` and `suppressions`
([API_DESIGN.md](API_DESIGN.md) §2). Use **synthetic data only**: records cannot be deleted
(OD-013). `PIPELINE_IMPORT_ENABLED=false` switches imports off. Each inbound message creates an
`engagement` task to extract evidence; with the default simulated model it **waits in the queue**
until a model is configured (see §5 before doing that: it processes every waiting reply and costs
money).

## 3. Command reference

| Command | Effect | Destructive? |
|---|---|---|
| `make help` | List targets | no |
| `make up` | Build/start everything, wait for health | no |
| `make observability` | As `make up`, plus a trace collector and Jaeger at http://127.0.0.1:16686 | no |
| `make down` | Stop and remove containers; **keeps data volumes** | no |
| `make build` | Rebuild/pull images | no |
| `make restart [SERVICE=x]` | Restart all or one service | no |
| `make logs [SERVICE=x]` | Follow logs | no |
| `make ps` | Status + health | no |
| `make shell [SERVICE=x]` | `sh` inside a container (default `postgres`) | no |
| `make psql` / `make redis-cli` | DB / Redis consoles | no (but you can modify data) |
| `make config` | Validate the three Compose files | no |
| `make test-infra-up` / `make test-infra-down` | Start/stop isolated test infra (ephemeral) | test data only |
| `make install` | Install workspace dependencies from the lockfile (toolbox container) | no |
| `make lint` | ESLint (type-aware) + Prettier check, inside Docker | no |
| `make format` | Apply Prettier formatting | rewrites files |
| `make typecheck` | `tsc` for every workspace via Turborepo, inside Docker | no |
| `make test-e2e` | Playwright browser tests against production images (first run downloads a ~2 GB image) | no (ephemeral data) |
| `make test-chaos` | Kill and wipe containers of the production images; work must survive ([TESTING_STRATEGY.md](TESTING_STRATEGY.md) §8) | no (ephemeral data) |
| `make images` | Build the production images (nothing is deployed) | no |
| `make scan-images` | Scan the production images for vulnerabilities and secrets (after `make images`) | no |
| `make compose-lint` | Check the Compose files against the container hardening rules | no |
| `make prod-up` / `make prod-down` | Start/stop a local trial of the production stack at https://localhost:8443; keeps its data ([DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) §6) | adds data |
| `make prod-smoke` | Throwaway production stack: check it and remove it | no (own data only) |
| `make test-unit` | Unit tests (Vitest) for every workspace; no database needed | no |
| `make tools-shell` | Shell in the toolbox (node, pnpm, turbo available) | no |
| `make migrate` | Create roles/extensions and apply pending migrations (also runs automatically on `make up`) | modifies schema |
| `make db-generate NAME=x` | Generate a SQL migration from schema changes (review before commit) | adds files |
| `make seed` | Create a development owner and tenant (idempotent; refuses production) | adds data |
| `make test` | Unit, integration and contract tests in the isolated, offline test stack | no (ephemeral data) |
| `make secrets-scan` | gitleaks over the Git history | no |
| `make ci-lint` | Lint GitHub Actions workflows | no |
| `make clean` | **DESTRUCTIVE**: removes containers **and volumes** (all local DB/Redis data). Prompts for the word `delete` | **YES** |

Development sign-in after `make seed`: `owner@growthpilot.test` / `growthpilot-local-dev`
(`SEED_EMAIL`, `SEED_PASSWORD` in `.env.example`). These credentials are for local use only.

### Toolchain notes (GP-1.01)

- Toolchain targets run in the `toolbox` container (Node 26.13.1, pnpm 12.23.0) and first sync
  dependencies from `pnpm-lock.yaml`, so they work straight after cloning.
- `node_modules/` is created in your checkout (git-ignored) so your editor can resolve types; it
  contains Linux binaries — do not run it on the host.
- Adding a dependency: `make tools-shell`, then `pnpm add --save-exact <pkg> --filter <workspace>`;
  commit `package.json` + `pnpm-lock.yaml` in a separate, justified commit.
- Linux hosts: the Makefile runs toolchain containers with your UID/GID (`HOST_UID`/`HOST_GID`). If you
  call `docker compose` directly on Linux with a UID other than 1000, export those variables first.

## 4. Daily workflow (from Phase 1)

1. `git switch develop && git pull` → `git switch -c feature/GP-1.xx-short-name`.
2. `make up`; edit code on the host — containers hot-reload via bind mounts.
3. Run `make lint typecheck test` before pushing.
4. Update docs in the same branch; open PR to `develop` ([GIT_WORKFLOW.md](GIT_WORKFLOW.md)).

Running one-off package commands: `make tools-shell` (any workspace) or `make shell SERVICE=api`. Adding a dependency is a reviewed change (lockfile diff in PR).

## 5. Working with real providers locally

Default local mode uses fake LLM and integration adapters. To run a real agent execution, put
`ANTHROPIC_API_KEY` in `.env` (never commit), set a small tenant budget, and keep
`EXTERNAL_COMMUNICATION_ENABLED=false`. Mail always goes to Mailpit in dev.

## 6. Resetting

- Restart cleanly, keep data: `make down && make up`.
- Wipe everything local: `make clean` (confirmation required), then `make up` (and `make migrate seed` from Phase 1).
