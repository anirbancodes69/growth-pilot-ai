# GrowthPilot AI — System Architecture

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Status:** core platform partly IMPLEMENTED (see CURRENT.md) · **Authoritative for:** components, boundaries, tech stack, cross-cutting design

Related: [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) · [ORCHESTRATION.md](ORCHESTRATION.md) · [DATABASE_DESIGN.md](DATABASE_DESIGN.md) · [SECURITY.md](SECURITY.md) · [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) · [DECISIONS.md](DECISIONS.md)

## 1. Architectural style

**Modular monolith codebase, deployed as a small number of processes** ([ADR-0002](decisions/0002-modular-monolith-with-worker-processes.md)).

- One TypeScript monorepo; domain modules with explicit interfaces and no cross-module table access.
- Four runtime processes, each its own container: `web`, `api`, `agent-runtime`, `scheduler`.
- PostgreSQL is the **system of record** for all business data *and* all execution state.
  Redis/BullMQ is a **transport** for work dispatch, never the only copy of anything important.
- Production agents are **logical components** loaded by the agent runtime; each has its own
  queue, so any agent can later be moved to a dedicated worker pool without code changes.

Microservices are explicitly deferred: for a solo operator they multiply deployment, observability
and consistency costs without a current scaling need. Module boundaries keep the split option open.

## 2. Context diagram

```mermaid
flowchart LR
  operator([Operator / Tenant users]) -->|HTTPS| web[web: Next.js]
  web -->|REST /api/v1| api[api: NestJS]
  api --> pg[(PostgreSQL + pgvector)]
  api --> redis[(Redis / BullMQ)]
  scheduler[scheduler] --> pg
  scheduler --> redis
  runtime[agent-runtime workers] --> pg
  runtime --> redis
  runtime -->|LLM calls| claude[[Claude API]]
  runtime -->|via Tool Gateway + Policy Engine| ext[[Search / directories / email / calendar]]
  runtime -->|untrusted fetch requests| inspector[web-inspector sandbox]
  inspector -->|egress only| internet[[Public websites]]
```

`web-inspector` arrives in Phase 2 ([ADR-0015](decisions/0015-isolated-web-inspector.md)).

## 3. Components

| Component | Process | Responsibilities | Phase |
|---|---|---|---|
| **web** | `web` | Operator UI: auth screens, agents, workflow runs, tasks/executions monitor, approvals inbox, lead review | 1 |
| **api** | `api` | REST API, authN/Z, tenant context, validation, task creation, approvals, read models | 1 |
| **Control plane modules** | `api` + `agent-runtime` + `scheduler` (shared packages) | Agent registry, task service, policy engine, budget service, approval service, event outbox | 1 |
| **agent-runtime** | `agent-runtime` (N replicas) | BullMQ consumers per agent queue; executes agents; Tool Gateway; event router | 1 |
| **scheduler** | `scheduler` (1 active, leader-locked) | Cron schedules, outbox relay, lease reaper, Redis↔Postgres reconciliation, retention jobs | 1 |
| **web-inspector** | `web-inspector` | Sandboxed fetching/rendering of untrusted websites; no access to DB/Redis | 2 |
| **PostgreSQL + pgvector** | `postgres` | Business records, execution state, events, audit, semantic memory | 0 (infra) |
| **Redis** | `redis` | BullMQ queues, rate-limit counters, short-lived locks | 0 (infra) |
| **Mailpit** | `mailpit` | Local SMTP sink (dev/test only) | 0 (infra) |

### 3.1 Control plane (logical)

The control plane is a set of modules, not a separate service:

| Module | Owns | Key interface |
|---|---|---|
| Agent Registry | `agents`, `agent_versions`, `tenant_agent_configs` | `getAgent(key, version?)`, `listAgents()`, `syncDefinitions()` |
| Task Service | `workflow_runs`, `tasks`, `agent_executions` | `createTask()`, `cancelTask()`, `claimTask()`, `completeExecution()` |
| Policy Engine | policy rules (code) + `policy_decisions` | `evaluate(ActionRequest) → PolicyDecision` |
| Budget Service | `usage_records`, budget columns | `reserve()`, `commit()`, `check()` |
| Approval Service | `approvals` | `request()`, `resolve()` |
| Event Outbox | `events`, `event_consumptions` | `append(tx, event)`, relay, `consumeOnce()` |
| Tool Gateway | tool registry (code) + `tool_calls` | `invoke(ctx, toolKey, input)` — the **only** path to side effects |

## 4. Technology stack

| Concern | Choice | Why (ADR) |
|---|---|---|
| Language | TypeScript 6.0 (strict) on Node.js 26 LTS everywhere | One language across UI, API, agents, contracts ([0003](decisions/0003-typescript-monorepo-stack.md), versions [0017](decisions/0017-toolchain-versions.md)) |
| Monorepo | pnpm workspaces + Turborepo | Fast, strict dependency isolation, cached task graph ([0003](decisions/0003-typescript-monorepo-stack.md)) |
| Frontend | Next.js (App Router) + React + Tailwind CSS | Preferred stack. The console loads data in the browser through a same-origin proxy to the API ([API_DESIGN.md](API_DESIGN.md) §2); the web process holds no credentials and has no database access |
| Backend | NestJS (REST) | DI, modules, guards/interceptors match control-plane needs |
| Schemas | Zod (single schema language) | Shared runtime validation for API, events, agent I/O, LLM structured output ([0012](decisions/0012-zod-schema-language.md)) |
| Database | PostgreSQL 17 + pgvector | System of record + semantic memory in one store ([0004](decisions/0004-postgresql-system-of-record.md)) |
| ORM / migrations | Drizzle ORM + SQL migrations | SQL-first, RLS-friendly, typed ([0011](decisions/0011-drizzle-orm-sql-migrations.md)) |
| Queue | BullMQ on Redis | Sufficient with Postgres-durable state ([0005](decisions/0005-bullmq-for-mvp-temporal-deferred.md)) |
| LLM | Claude API via Anthropic TypeScript SDK, behind `LlmProvider` interface | Initial provider; replaceable ([0009](decisions/0009-self-hosted-agent-loop-on-claude-api.md)) |
| Logging | pino (JSON) | Fast structured logs |
| Telemetry | OpenTelemetry SDK; Jaeger optional locally | Vendor-neutral ([0014](decisions/0014-observability-stack.md)) |
| Testing | Vitest, Supertest, Playwright, custom agent eval harness | ([0013](decisions/0013-testing-frameworks.md)) |
| Containers | Docker, Compose v2; AWS later | ([0010](decisions/0010-docker-first-single-host-first.md)) |

**Changes from the preferred stack:** Vitest instead of Jest (native TS/ESM, faster, Jest-compatible
API); Drizzle chosen as the data layer (the prompt left this open). Both are recorded as ADRs and
reversible before Phase 1 code exists.

## 5. Repository structure (target)

```
apps/
  web/                  Next.js operator UI
  api/                  NestJS REST API (control plane HTTP surface)
services/
  agent-runtime/        Agent worker process (BullMQ consumers, Tool Gateway, event router)
  scheduler/            Cron, outbox relay, lease reaper, reconciliation, retention
  web-inspector/        (Phase 2) sandboxed fetch/render service
packages/
  config/               tsconfig/eslint presets + env schema loader
  shared/               logger, errors, ids (UUIDv7), clock, money, telemetry helpers
  platform/             process plumbing: dependency health checks, heartbeat, graceful shutdown
  testing/              test-stack config, polling and contract-snapshot helpers
  contracts/            Zod schemas: event envelope + events, API DTOs, agent I/O, error format
  db/                   Drizzle schema, migrations, tenant-scoped transaction helper
  control-plane/        Agent registry, task service, tool gateway (shared by api and workers)
  policy/               Policy engine (pure, deterministic, heavily tested)
  agent-sdk/            defineAgent(), Tool interface, LlmProvider interface + Anthropic/fake providers, execution context
  agents/               Production agent definitions (one folder per agent key)
  integrations/         Provider adapters (search, directories, email…) + SSRF-safe HTTP client
infrastructure/
  docker/               Dockerfiles, Postgres init, per-service config
  monitoring/           (when introduced) otel-collector / Grafana config
tests/
  integration/  contract/  e2e/  evaluation/
docs/  .claude/  scripts/
```

**Deviations from the initial proposal (and why):**

| Change | Reason |
|---|---|
| Added `packages/db`, `packages/policy`, `packages/agents`, `packages/integrations` | These are shared by `api`, `agent-runtime` and `scheduler`; isolating them enforces module boundaries and makes the policy engine independently testable |
| Added `packages/platform` and `packages/testing` | Process lifecycle code is shared by three services; test helpers are shared by all workspaces (GP-1.02, GP-1.05) |
| Agent definitions in `packages/agents`, not inside `services/agent-runtime` | Lets future dedicated worker pools load a subset of agents; keeps agents testable without the worker |
| `infrastructure/scripts` merged into root `scripts/` | Avoids two script locations |
| No empty folders created in Phase 0 | Folders are created by the task that first puts real code in them |

## 6. Cross-cutting design

### 6.1 Request & tenant context
Every API request resolves `{userId, tenantId, role}` from the session; every DB transaction runs
`SET LOCAL app.tenant_id = …` so PostgreSQL RLS applies ([ADR-0007](decisions/0007-tenant-isolation-rls.md)).
Agent executions carry the same context, derived from the task record — never from LLM output.

### 6.2 Side effects
All external side effects (HTTP to third parties, email, calendar, CRM writes outside GrowthPilot)
go through the Tool Gateway, which asks the Policy Engine first ([ADR-0008](decisions/0008-central-policy-engine.md)).
Agents never hold raw credentials; adapters resolve them server-side.

### 6.3 Consistency
Domain writes + outbox event append happen in **one PostgreSQL transaction**. The relay publishes
after commit; consumers are idempotent ([ADR-0006](decisions/0006-transactional-outbox.md)).

### 6.4 Identifiers & time
UUIDv7 primary keys generated in the application; all timestamps `timestamptz` in UTC; money in
integer **micro-USD** (`*_micros bigint`) to avoid float errors.

### 6.5 Configuration
12-factor: configuration via environment variables validated at startup by a Zod schema
(`@growthpilot/config/env`). A missing/invalid variable fails fast with a clear message.

### 6.6 Error handling
Typed domain errors (`packages/shared`) mapped to RFC 9457 problem responses by the API.
Agent/tool errors are classified **retryable** vs **non-retryable** ([AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md) §5).

## 7. Scaling path

| Trigger | Response |
|---|---|
| One agent's queue backlog starves others | Run a dedicated `agent-runtime` replica with `AGENT_QUEUES=website_audit` |
| CPU-heavy auditing | Scale `web-inspector` independently |
| Single host saturated / HA required | Move to ECS (see [DEPLOYMENT.md](DEPLOYMENT.md)) |
| Workflows need multi-day durable timers, complex compensation | Re-evaluate Temporal ([ADR-0005](decisions/0005-bullmq-for-mvp-temporal-deferred.md)) |
| Read load from analytics | PostgreSQL read replica for Growth Analyst queries |
