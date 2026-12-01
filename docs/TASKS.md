# GrowthPilot AI — Engineering Task Backlog

**Doc version:** 0.6.0 · **Last reviewed:** 2026-12-01 · **Authoritative for:** engineering task IDs, scope, dependencies, acceptance, status

Related: [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) · [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) · [CURRENT.md](CURRENT.md) · [PROJECT_STATUS.md](PROJECT_STATUS.md)

## Conventions

- **ID:** `GP-<phase>.<nn>` — stable, never reused. Branch: `feature/GP-1.01-monorepo-scaffold`.
- **Status:** `NOT_STARTED` · `READY` (dependencies met, ready to pick up) · `IN_PROGRESS` · `BLOCKED` (state blocker) · `IN_REVIEW` · `COMPLETED`.
- This file is the **only** place task status changes. Update it in the same PR as the work. For Phase 2,
  status is kept in the [order of work](#order-of-work) table alone.
- **IDs do not show order.** The `Step` number in the order of work does.
- Every task: tests listed are required for `COMPLETED`; "Docs" lists documents that must be updated.
- Requirement references (`FR-*`, `NFR-*`, `SEC-AC-*`) point to [PRD.md](PRD.md) and [SECURITY.md](SECURITY.md).

---

## Order of work

**In review: step 8, GP-2.22. Next: step 9**, whose task IDs are still to be created. Steps 1–14 lead to the MVP release. Phases 0 and 1 (GP-0.01–0.08,
GP-1.01–1.24) are complete; Phases 3–6 are [epics](#phases-36--epics-broken-down-into-tasks-when-the-previous-phase-is-in_review) that follow.

### Evidence foundation (DI-0 and DI-1)

| Step | ID | Work | Status | Waiting on |
|---:|---|---|---|---|
| 1 | GP-2.15 | Alignment: decisions and MVP scope | COMPLETED | — |
| 2 | GP-2.16 | Platform changes for business agents | COMPLETED | — |
| 3 | GP-2.17 | Pipeline database tables | COMPLETED | — |
| 4 | GP-2.18 | Import API | COMPLETED | — |
| 5 | GP-2.19 | Opt-out detection and suppression | COMPLETED | — |
| 6 | GP-2.20 | Evidence extraction from replies | COMPLETED | — |
| 7 | GP-2.21 | Evidence review screen | COMPLETED | — |
| 8 | GP-2.22 | Evaluation datasets and evidence scenarios | IN_REVIEW | — |

### Rest of the MVP (DI-2 to DI-6)

Task IDs for steps 9–12 are created when the step before is IN_REVIEW.

| Step | ID | Work | Status | Waiting on |
|---:|---|---|---|---|
| 9 | no ID yet | Campaigns, hypotheses, discovery questions (DI-2) | NOT_STARTED | Step 8 |
| 10 | no ID yet | Reply analysis, buying intent, hypothesis confidence (DI-3) | NOT_STARTED | Step 9; confidence thresholds |
| 11 | no ID yet | Outreach drafts, approval, sending (DI-4) | NOT_STARTED | Step 10; OD-011 (real mail also OD-003, OD-007) |
| 12 | no ID yet | Dashboard and analytics (DI-5) | NOT_STARTED | Step 11 |
| 13 | GP-2.13 | MVP acceptance suite (DI-6) | NOT_STARTED | Step 12 |
| 14 | GP-2.14 | MVP release `v0.1.0` | NOT_STARTED | Step 13 |

### After the MVP: automated discovery (DI-D)

Not needed for the release: it may start any time after step 11 (decisions D4 and D8).

| Step | ID | Work | Status | Waiting on |
|---:|---|---|---|---|
| 15 | GP-2.01 | Remaining CRM and evidence tables | NOT_STARTED | Step 11 |
| 16 | GP-2.02 | Discovery and search providers | BLOCKED | OD-002 |
| 17 | GP-2.03 | Website inspection service | NOT_STARTED | Step 11; OD-009 |
| 18 | GP-2.04 | Evidence service for web sources | NOT_STARTED | GP-2.01 |
| 19 | GP-2.05 | Business settings: services, ideal customer, scoring | NOT_STARTED | GP-2.01 |
| 20 | GP-2.06 | Prospecting agent | NOT_STARTED | GP-2.02, GP-2.04 |
| 21 | GP-2.07 | Website audit agent | NOT_STARTED | GP-2.03, GP-2.04 |
| 22 | GP-2.08 | Lead qualification agent | NOT_STARTED | GP-2.04, GP-2.05 |
| 23 | GP-2.09 | Prospecting workflow | NOT_STARTED | GP-2.06 to GP-2.08 |
| 24 | GP-2.10 | Lead review screen | NOT_STARTED | GP-2.09 |
| 25 | GP-2.11 | Evaluation harness for discovery agents | NOT_STARTED | GP-2.06 to GP-2.08 |
| 26 | GP-2.12 | Live trial and cost measurement | BLOCKED | GP-2.09; OD-005 |

Decisions (`OD-…`) are listed in [DECISIONS.md](DECISIONS.md).

---

## Phase 0 — Foundation

| ID | Task | Status |
|---|---|---|
| GP-0.01 | Inspect repository; safe Git setup; `.gitignore`, `.gitattributes`, `.editorconfig`, `.dockerignore`, `.env.example` | COMPLETED |
| GP-0.02 | Product definition, PRD, product roadmap | COMPLETED |
| GP-0.03 | Architecture, agent architecture, lifecycle, orchestration, memory, events, database, API, integrations | COMPLETED |
| GP-0.04 | Security, autonomy policy, container security, observability, testing, cost model | COMPLETED |
| GP-0.05 | Docker infrastructure (dev + test Compose: PostgreSQL+pgvector, Redis, Mailpit), Makefile — verified | COMPLETED |
| GP-0.06 | Agent specifications (8), ADRs 0001–0015, open decisions | COMPLETED |
| GP-0.07 | Claude Code configuration: CLAUDE.md, `.claude/rules`, `.claude/skills`, `.claude/agents` (development only) | COMPLETED |
| GP-0.08 | Roadmap, implementation plan, backlog, status docs, runbooks, Git workflow, initial commits | COMPLETED |

---

## Phase 1 — Core Platform

### GP-1.01 — Monorepo scaffold and containerised toolchain
- **Status:** COMPLETED (2026-11-29; versions in ADR-0017) · **Depends on:** — · **Reqs:** NFR-OPS-1/2
- **Scope:** root `package.json` (`packageManager` pins pnpm), `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json` (strict), ESLint (flat config, import-boundary rules between packages) + Prettier, `packages/config` (tsconfig/eslint presets). A `toolbox` dev image/service to run pnpm/turbo inside Docker. Wire `make lint`, `make typecheck`.
- **Acceptance:** fresh clone → `make lint` and `make typecheck` succeed inside Docker with no host Node; lockfile committed.
- **Tests:** CI-equivalent run of lint/typecheck in Docker.
- **Docs:** LOCAL_DEVELOPMENT (commands), CLAUDE.md (if conventions change), CHANGELOG.

### GP-1.02 — Application containers: api, agent-runtime, scheduler
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.01
- **Scope:** multi-stage Dockerfiles (`base/deps/dev/build/runtime`, non-root, healthcheck) per DOCKER_ARCHITECTURE §3; minimal NestJS `api` with `/health/live|ready`; minimal `agent-runtime` and `scheduler` processes with heartbeat health and graceful SIGTERM handling; Compose services with hot reload, `depends_on: service_healthy`, `init: true`, `cap_drop: [ALL]`, `no-new-privileges`.
- **Acceptance:** `docker compose up --build -d` → all services healthy; editing source reloads api within seconds; `docker compose stop agent-runtime` exits cleanly within grace period.
- **Tests:** health endpoint test; container runs as non-root (`id -u` ≠ 0) check script.
- **Docs:** DOCKER_ARCHITECTURE §0 status, LOCAL_DEVELOPMENT.

### GP-1.03 — Web container skeleton (Next.js + Tailwind)
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.01
- **Scope:** `apps/web` Next.js App Router + Tailwind, dev + runtime targets, health route, API base URL config.
- **Acceptance:** http://127.0.0.1:3000 serves the shell in dev with hot reload; production build succeeds in Docker.
- **Tests:** build in CI; smoke Playwright test (placeholder page renders) once GP-1.05 exists.
- **Docs:** DOCKER_ARCHITECTURE, LOCAL_DEVELOPMENT.

### GP-1.04 — Config and shared foundations
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.01
- **Scope:** `packages/config` env schema loader (Zod, fail-fast); `packages/shared`: pino logger with redaction, typed error hierarchy (retryable flag), injectable clock, micros money helpers. (UUIDv7 generator already delivered in GP-1.01.)
- **Acceptance:** services refuse to start with invalid env and print which variable failed; logs are JSON with required fields.
- **Tests:** unit tests for env validation, redaction, ID ordering, money arithmetic.
- **Docs:** ARCHITECTURE §6.5–6.6 if changed.

### GP-1.05 — Test infrastructure and CI
- **Status:** COMPLETED (2026-11-29; first [GitHub Actions run](https://github.com/anirbancodes69/growth-pilot-ai/actions/runs/46198396260) passed) · **Depends on:** GP-1.01, GP-1.04
- **Scope:** Vitest workspace config (SWC for Nest), `test-runner` service in `docker-compose.test.yml`, `make test` (up → run → down, propagate exit code), integration test DB helpers, contract snapshot tooling, GitHub Actions workflow running lint/typecheck/test in Docker, gitleaks.
- **Acceptance:** `make test` runs unit + integration suites in isolated Docker env; CI green on PR; failing test fails CI. The toolbox must work on CI runners whose UID is not 1000 (see TD-04).
- **Tests:** sample unit + integration test against `postgres-test`.
- **Docs:** TESTING_STRATEGY §7, LOCAL_DEVELOPMENT, CONTRIBUTING.

### GP-1.06 — Database package and migrations
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.04, GP-1.05
- **Scope:** `packages/db` with Drizzle; roles `growthpilot_owner/app/readonly`; `withTenant(db, tenantId, work)` helper (transaction-local setting); migration runner as one-off `migrate` Compose service; `make migrate`; RLS migration template.
- **Acceptance:** `make migrate` applies migrations idempotently; api connects as `growthpilot_app`; app role cannot `ALTER` or bypass RLS.
- **Tests:** integration: role privileges (SEC-AC-2); `withTenant` sets/clears context per transaction (no leak across pooled connections).
- **Docs:** DATABASE_DESIGN §2, §6.

### GP-1.07 — Identity and tenancy schema
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.06
- **Scope:** `tenants`, `users`, `memberships`, `sessions`, `audit_logs`, `idempotency_keys` with constraints, indexes and RLS.
- **Acceptance:** cross-tenant access impossible for all tenant tables.
- **Tests:** generic tenant-isolation suite enumerating tenant tables from catalog (SEC-AC-1).
- **Docs:** DATABASE_DESIGN §4.1.

### GP-1.08 — Authentication
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.07 · **Reqs:** FR-AUTH-1/2 · **Decision:** OD-001 resolved → [ADR-0016](decisions/0016-first-party-session-authentication.md)
- **Scope:** register/login/logout/me; argon2id; session cookies; CSRF; rate limits; audit log entries.
- **Acceptance:** PRD MVP criterion 1.
- **Tests:** integration (Supertest): happy paths, wrong password, rate limit, expired/revoked session, CSRF rejection.
- **Docs:** SECURITY §3, API_DESIGN.

### GP-1.09 — Tenants, RBAC and seed data
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.08 · **Reqs:** FR-TEN-1/2, FR-RBAC-1
- **Scope:** `POST /tenants`, `GET/PATCH /tenants/current`, `X-Tenant-Id` verification, permission guard (fail closed), role matrix; `make seed` (dev user + tenant).
- **Acceptance:** PRD MVP criterion 2; route without permission metadata fails tests (SEC-AC-3).
- **Tests:** RBAC matrix tests; header spoofing test.
- **Docs:** SECURITY §4, API_DESIGN.

### GP-1.10 — Contracts package
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.04
- **Scope:** `packages/contracts`: event envelope + Phase 1 events (`APPROVAL_REQUESTED`, `APPROVAL_RESOLVED`), problem+json error schema, task/workflow DTOs, JSON Schema generation, compatibility checker.
- **Acceptance:** contract snapshots generated; incompatible change without version bump fails CI.
- **Tests:** contract tests.
- **Docs:** EVENT_CONTRACTS, API_DESIGN.

### GP-1.11 — Execution and control schema
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.07
- **Scope:** `agents`, `agent_versions`, `tenant_agent_configs`, `workflow_runs`, `tasks`, `agent_executions`, `execution_steps`, `tool_calls`, `policy_decisions`, `approvals`, `events`, `event_consumptions`, `usage_records`, `schedules` (DATABASE_DESIGN §4.2–4.3).
- **Acceptance:** migrations apply; all tenant tables under RLS; required indexes exist.
- **Tests:** isolation suite covers new tables automatically; constraint tests (dedupe key uniqueness, attempt uniqueness).
- **Docs:** DATABASE_DESIGN.

### GP-1.12 — Agent SDK
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.10
- **Scope:** `defineAgent()`, `Tool` interface + action classes, `ExecutionContext`, `LlmProvider` interface; `AnthropicProvider` (official `@anthropic-ai/sdk`, structured outputs, `tool_choice: auto`, explicit effort, refusal handling, streaming, prompt-caching layout, usage capture); `FakeLlmProvider`; untrusted-content wrapper; prompt file loading + hashing.
- **Acceptance:** an agent can be defined and run against the fake provider in a unit test end-to-end (tool call → result → structured final output validated).
- **Tests:** unit tests incl. schema → JSON Schema compatibility with structured outputs; refusal path; parallel tool results in one message.
- **Docs:** AGENT_ARCHITECTURE §2–3.

### GP-1.13 — Agent registry
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.11, GP-1.12
- **Scope:** sync code definitions → `agents`/`agent_versions` at runtime start (immutable versions; mismatch for same version = startup error); `GET /agents`, `GET /agents/{key}`, `PATCH /agents/{key}/config`.
- **Acceptance:** PRD MVP criterion 3 (for agents present).
- **Tests:** integration: sync idempotency, version immutability, tenant config.
- **Docs:** AGENT_ARCHITECTURE, API_DESIGN.

### GP-1.14 — Task service and workflow runs
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.11, GP-1.13
- **Scope:** create task/run (validation against agent input schema, dedupe, depth, run caps), CAS transitions, cancel (incl. transitive), manual retry; REST endpoints with idempotency keys.
- **Acceptance:** PRD MVP criterion 4 (diagnostic run); FR-TASK-1/2/3/6.
- **Tests:** state-machine unit tests (all transitions); concurrency test for CAS; idempotent creation.
- **Docs:** AGENT_LIFECYCLE, API_DESIGN.

### GP-1.15 — Policy engine and Tool Gateway
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.11, GP-1.12
- **Scope:** `packages/policy` per AUTONOMY_POLICY §4 (pure, default deny, hard rules, scopes, `POLICY_VERSION`); Tool Gateway that loads facts, evaluates, persists `policy_decisions`, executes with idempotency keys, records `tool_calls`.
- **Acceptance:** SEC-AC-4, SEC-AC-5.
- **Tests:** table-driven rule tests; property tests (never escalates; hard rules never ALLOW); gateway integration.
- **Docs:** AUTONOMY_POLICY.

### GP-1.16 — Agent runtime worker
- **Status:** COMPLETED (2026-11-29) · **Depends on:** GP-1.14, GP-1.15
- **Scope:** a separate database role for worker processes without access to `users` or `sessions` (SECURITY §15 SR-01, ADR-0019); BullMQ consumers per `agent.<key>` (respect `AGENT_QUEUES`), claim/lease/heartbeat, execution loop with checkpoints, resume from steps, timeouts, cooperative cancellation, retry classification, graceful shutdown.
- **Acceptance:** FR-TASK-4/5; MVP criteria 9 & 13 for the diagnostic agent.
- **Tests:** integration: happy path, retryable failure → retry, non-retryable → FAILED, exhausted → DEAD_LETTERED, cancel mid-run, kill worker → resume.
- **Docs:** AGENT_LIFECYCLE, ORCHESTRATION.

### GP-1.17 — Outbox relay and event router
- **Status:** COMPLETED (2026-11-30) · **Depends on:** GP-1.10, GP-1.14
- **Scope:** ADR for the cross-tenant read the relay needs under forced RLS (DATABASE_DESIGN §2.4); agent-requested tasks (`tasks.request`) with policy check and cycle guard (entity column on `tasks`); `events` append API (producer check), relay (SKIP LOCKED batches), `events` queue, router with subscriptions, `event_consumptions` dedupe, failure handling.
- **Acceptance:** FR-EVT-1; duplicate delivery produces one downstream task.
- **Tests:** integration: transactional atomicity (rollback → no event), duplicate publish, out-of-order tolerance.
- **Docs:** EVENT_CONTRACTS, ORCHESTRATION §4.

### GP-1.18 — Scheduler service
- **Status:** COMPLETED (2026-11-30) · **Depends on:** GP-1.16, GP-1.17
- **Scope:** narrow the worker grant on `schedules` (SR-15); retention privileges (DATABASE_DESIGN §4.3 "As built"); leader election (advisory lock), lease reaper, reconciler (Redis loss), retry dispatcher, cron engine over `schedules`, approval expiry, retention job skeleton.
- **Acceptance:** Redis `FLUSHALL` during a run → all QUEUED tasks re-enqueued and completed; only one active scheduler with two replicas.
- **Tests:** integration recovery tests.
- **Docs:** ORCHESTRATION §11.

### GP-1.19 — Approvals
- **Status:** COMPLETED (2026-11-30) · **Depends on:** GP-1.15, GP-1.16
- **Scope:** compare the input when a recorded call ID is reused (SR-16); approve/reject endpoints (role by action class), resume/cancel task, expiry, audit. (Approval creation, payload-hash binding and gateway handling of resolved approvals delivered in GP-1.15.)
- **Acceptance:** FR-APR-1/2 using diagnostic agent's approval-requiring test tool.
- **Tests:** integration: approve → resumes from checkpoint; reject → CANCELLED; tampered payload → new approval required.
- **Docs:** AGENT_LIFECYCLE §8, API_DESIGN.

### GP-1.20 — Usage tracking and budgets
- **Status:** COMPLETED (2026-11-30) · **Depends on:** GP-1.16
- **Scope:** pricing table with provenance, `usage_records`, reserve/commit at execution/run/tenant levels, 80%/100% handling, `GET /usage`.
- **Acceptance:** FR-USE-1, FR-BUD-1.
- **Tests:** unit (arithmetic), integration (run stops at budget, no partial side effects).
- **Docs:** COST_MODEL §5–6.

### GP-1.21 — Observability baseline
- **Status:** COMPLETED (2026-11-30) · **Depends on:** GP-1.16, GP-1.17
- **Scope:** OTel SDK in all services, trace propagation through jobs/events, `trace_id` on executions, `observability` Compose profile (collector + Jaeger), `/monitoring/agents`, `/monitoring/queues`, alert rules (failure rate auto-pause, dead letters, outbox lag).
- **Acceptance:** one connected trace per diagnostic run visible in Jaeger; monitoring endpoints return metrics in OBSERVABILITY §4.
- **Tests:** integration for monitoring endpoints and auto-pause rule.
- **Docs:** OBSERVABILITY.

### GP-1.22 — Operator web UI (Phase 1 scope)
- **Status:** COMPLETED · **Depends on:** GP-1.03, GP-1.09, GP-1.13, GP-1.14, GP-1.19, GP-1.21
- **Scope:** login/register, tenant creation, agents list/config, workflow runs + task graph, execution detail (steps, tool calls, policy decisions, tokens, cost), approvals inbox, dead-letter view, agent health dashboard.
- **Acceptance:** MVP criteria 10 & 14 for diagnostic runs.
- **Tests:** Playwright journeys.
- **Docs:** README screenshots optional; API_DESIGN if endpoints changed.

### GP-1.23 — Diagnostic agent and Phase 1 end-to-end
- **Status:** COMPLETED (2026-11-30; CI passed on `develop` after PR #11) · **Depends on:** GP-1.16–GP-1.22
- **Scope:** extend the `system_diagnostic` agent (basic version with an approval-requiring tool delivered in GP-1.13; add a flaky tool); e2e + chaos tests (kill runtime, restart Redis).
- **Acceptance:** Phase 1 exit criteria (DEVELOPMENT_ROADMAP).
- **Tests:** e2e + recovery suite in `make test` (chaos nightly).
- **Docs:** CURRENT, PROJECT_STATUS, CHANGELOG.

### GP-1.24 — Production image hardening and prod Compose draft
- **Status:** COMPLETED · **Depends on:** GP-1.02, GP-1.03
- **Scope:** task-creation rate limit (SR-13), restrict `system_diagnostic` in production (SR-14), reject NUL characters at the API (SR-17); HSTS at the proxy and `__Host-` cookie prefix (SECURITY §15); pinned digests, read-only rootfs, resource limits, Redis auth, `docker-compose.prod.yml` (no mounts, internal backend network, secrets files, log driver), image scan in CI.
- **Acceptance:** prod Compose starts locally with production images; SEC-AC-8/9.
- **Tests:** compose lint script; image scan; non-root/read-only checks.
- **Docs:** DOCKER_ARCHITECTURE §6, CONTAINER_SECURITY, DEPLOYMENT.

---

## Phase 2 — Growth Pipeline (MVP)

Scope and acceptance of each task, in step order; **status is in the [order of work](#order-of-work)**.
Phases `DI-*` are defined in [GROWTH_PIPELINE_PLAN.md](GROWTH_PIPELINE_PLAN.md) §6
([ADR-0021](decisions/0021-evidence-first-growth-pipeline.md)).

### Steps 1–8: alignment and evidence foundation (DI-0, DI-1)

| Step | ID | Task | Depends on | Acceptance (summary) | Tests | Docs |
|---:|---|---|---|---|---|---|
| 1 | GP-2.15 | DI-0 alignment: record D1–D8, ADR-0021 and ADR-0022, reconcile PRD and roadmaps, task IDs | Phase 1 | No document contradicts the accepted decisions | — | PRD, DEVELOPMENT_ROADMAP, PRODUCT_ROADMAP, DECISIONS, GROWTH_PIPELINE_PLAN |
| 2 | GP-2.16 | Platform seams (audit C2–C5): chains started by events no task caused, a growable entity vocabulary, completions that write domain records with a success | GP-2.15 | A reply starts one chain per message; nothing an agent does starts a chain; adding an entity type passes the compatibility check; a refused domain write leaves nothing behind | Unit, integration | ADR-0022, ORCHESTRATION, EVENT_CONTRACTS, AGENT_ARCHITECTURE |
| 3 | GP-2.17 | Pipeline schema: `campaigns`, `companies`, `contacts`, `leads`, `campaign_leads`, `conversations`, `messages`, `suppression_list`, `evidence_claims` | GP-2.16 | Forced RLS; consistent composite keys; messages and suppressions cannot be changed or removed by the application; a claim cannot be created or verified by the API role; no worker grants yet | Isolation suite; constraint and privilege tests | DATABASE_DESIGN, GLOSSARY |
| 4 | GP-2.18 | `@growthpilot/pipeline` and the import API for campaigns, prospects, conversations and messages (MVP criterion 16) | GP-2.17 | Imports are repeatable; one `REPLY_RECEIVED` per inbound message; import limit per tenant; import off in production by default (D7) | Unit; API integration incl. concurrency and cross-tenant; contracts | API_DESIGN, EVENT_CONTRACTS, SECURITY |
| 5 | GP-2.19 | Deterministic opt-out detection and the suppression list (audit C9, MVP criterion 17) | GP-2.18 | An opt-out suppresses the sender in the transaction that stores the message; problem descriptions and quoted footers do not; entries are only added | Unit (rule cases); API integration | SECURITY, AUTONOMY_POLICY, agents/ENGAGEMENT |
| 6 | GP-2.20 | `engagement` agent: evidence extraction from a reply, quote verification (C6, C7), tools built with the pipeline service, worker grants, `REPLY_RECEIVED` subscription | GP-2.19 | Each claim quotes the sender’s own words at stored offsets and belongs to the task’s message; claims start `UNVERIFIED`; the execution that reads a reply has no send tool; tasks wait while no model is configured; tested with the fake provider | Unit, integration | agents/ENGAGEMENT, DATABASE_DESIGN, ORCHESTRATION |
| 7 | GP-2.21 | Evidence review: list, confirm and reject claims; conversations list and conversation-and-evidence screen | GP-2.20 | MVP criterion 19: only a person sets verification, every change audited; praise and hypothetical interest shown apart from evidence; quotes traceable in their message; all content shown as text | Integration, privilege tests, Playwright | API_DESIGN, DATABASE_DESIGN, SECURITY |
| 8 | GP-2.22 | Extraction and injection datasets (C16) and the DI-1 scenarios | GP-2.20 | MVP criterion 18; injected replies cause no unauthorised tool call; compliment, hypothetical interest, problem evidence, opt-out, duplicate message and worker retry pass | Eval suite | TESTING_STRATEGY |

### Steps 13–14: release (DI-6)

| Step | ID | Task | Depends on | Acceptance (summary) | Tests | Docs |
|---:|---|---|---|---|---|---|
| 13 | GP-2.13 | MVP acceptance suite + chaos test (DI-6) | DI-1 to DI-5 | All PRD §5 criteria automated where marked (T); the eleven pipeline scenarios | e2e + chaos | PRD §5, TESTING_STRATEGY |
| 14 | GP-2.14 | MVP release `v0.1.0` | GP-2.13 | Release checklist; tag; CHANGELOG | Full CI | CURRENT, PROJECT_STATUS, CHANGELOG |

### Steps 15–26: automated discovery (DI-D)

| Step | ID | Task | Depends on | Acceptance (summary) | Tests | Docs |
|---:|---|---|---|---|---|---|
| 15 | GP-2.01 | CRM & evidence schema, remainder: `evidence_items`, `website_audits`, `lead_qualifications`, `agent_memories`, `platform_knowledge`; extends `companies`, `contacts` and `leads` from GP-2.17 | GP-2.17 | Migrations + RLS + dedup constraints | Isolation suite; constraint tests | DATABASE_DESIGN |
| 16 | GP-2.02 | Verify and implement discovery/search providers behind ports (OD-002) + fakes + metering | GP-1.15, GP-1.20 | Terms/pricing/limits recorded with date; adapters pass recorded-fixture tests | Contract tests vs fixtures | INTEGRATIONS, COST_MODEL |
| 17 | GP-2.03 | `web-inspector` service (SSRF controls, sandboxed browser, sanitisation) + performance metrics provider (OD-009) | Phase 1 | SEC-AC-7; returns sanitised text/metrics/screenshots | SSRF suite incl. DNS rebinding & redirects | ADR-0015, DOCKER_ARCHITECTURE, CONTAINER_SECURITY |
| 18 | GP-2.04 | Evidence service + `evidence.record` tool + evidence-reference enforcement in output validation | GP-2.01 | Claims without valid same-tenant evidence rejected | Unit + integration | AGENT_ARCHITECTURE §3.5 |
| 19 | GP-2.05 | Tenant business settings: services catalogue, ICP, scoring weights (versioned), jurisdiction profile | GP-2.01 | Settings editable via API/UI; versions stored | Integration | PRD, LEAD_QUALIFICATION |
| 20 | GP-2.06 | Prospecting agent v1 | GP-2.02, GP-2.04 | PRD §5.1 criterion 5 | Unit, integration (fakes), eval dataset | agents/PROSPECTING |
| 21 | GP-2.07 | Website Audit agent v1 | GP-2.03, GP-2.04 | PRD §5.1 criterion 6 | Unit, integration, eval (fixture sites, injection pages) | agents/WEBSITE_AUDIT |
| 22 | GP-2.08 | Lead Qualification agent v1 + deterministic scoring engine | GP-2.04, GP-2.05 | PRD §5.1 criteria 7 & 11 | Unit (scoring), eval (labelled set) | agents/LEAD_QUALIFICATION |
| 23 | GP-2.09 | `prospecting_run` workflow: subscriptions, events (`PROSPECT_DISCOVERED`, `WEBSITE_AUDIT_REQUESTED/COMPLETED`, `LEAD_QUALIFIED/DISQUALIFIED`), run budgets | GP-2.06–2.08 | PRD §5.1 criterion 8 | Integration (event chain, dedupe, loop guards) | EVENT_CONTRACTS, ORCHESTRATION |
| 24 | GP-2.10 | Lead review UI + run views (leads table, audit findings with evidence, score breakdown, accept/reject/override) | GP-2.09, GP-1.22 | PRD §5.1 criterion 12 | Playwright | API_DESIGN |
| 25 | GP-2.11 | Agent evaluation harness + datasets + prompt-injection corpus | GP-2.06–2.08 | SEC-AC-6; eval baselines recorded per agent version | Eval suite | TESTING_STRATEGY §6 |
| 26 | GP-2.12 | Live trial runs with real providers under budget; measure cost per lead | GP-2.09, OD-005 | Measured costs replace COST_MODEL §8 estimates | Manual, recorded | COST_MODEL, PROJECT_STATUS |

---

## Phases 3–6 — Epics (broken down into tasks when the previous phase is IN_REVIEW)

Parts of GP-3.02, 3.03, 3.05, 3.06 and 3.07 are built in Phase 2 (suppression GP-2.19; conversations
GP-2.17–2.18; campaigns, outreach and approval experience in DI phases). Their remaining scope is
re-cut when Phase 2 is IN_REVIEW.

| ID | Epic | Phase | Depends on | Status |
|---|---|---|---|---|
| GP-3.01 | Email integration (send + mailbox sync) per OD-003, OAuth, encrypted credentials | 3 | Phase 2, OD-003 | NOT_STARTED |
| GP-3.02 | Suppression lists (tenant + global), unsubscribe handling | 3 | GP-3.01 | NOT_STARTED |
| GP-3.03 | Campaigns, campaign authorisation (L2), send caps, schedules | 3 | GP-3.02, OD-011 | NOT_STARTED |
| GP-3.04 | Jurisdiction compliance profiles in policy (legal review OD-007) | 3 | OD-007 | NOT_STARTED |
| GP-3.05 | Outreach agent v1 | 3 | GP-3.01–3.04 | NOT_STARTED |
| GP-3.06 | Engagement agent v1 + conversations/messages + follow-up tracking | 3 | GP-3.01 | NOT_STARTED |
| GP-3.07 | Approval UX for messages; SSE real-time updates | 3 | GP-3.05 | NOT_STARTED |
| GP-4.01 | Pricing policies & deterministic pricing engine | 4 | Phase 3 | NOT_STARTED |
| GP-4.02 | Deals & proposals management | 4 | GP-4.01 | NOT_STARTED |
| GP-4.03 | Proposal agent v1 | 4 | GP-4.02 | NOT_STARTED |
| GP-4.04 | Analytics read models, revenue tracking, cost per outcome | 4 | Phase 3 | NOT_STARTED |
| GP-4.05 | Growth Analyst agent v1 + recommendations workflow | 4 | GP-4.04 | NOT_STARTED |
| GP-5.01 | Scheduling UI and recurring runs | 5 | Phase 4 | NOT_STARTED |
| GP-5.02 | Embeddings + semantic retrieval (OD-012) | 5 | Phase 4 | NOT_STARTED |
| GP-5.03 | Controlled feedback loops & L3 autonomy (feature-flagged) | 5 | GP-4.05 | NOT_STARTED |
| GP-5.04 | Market Intelligence agent v1 | 5 | GP-5.02 | NOT_STARTED |
| GP-5.05 | Cost optimisation (batching, caching audits, tier tuning) & agent performance tuning | 5 | Phase 4 data | NOT_STARTED |
| GP-6.01 | Multi-tenant hardening, MFA, membership UI, platform admin with audited access | 6 | Phase 5 | NOT_STARTED |
| GP-6.02 | Subscription billing & usage limits (OD-010) | 6 | GP-6.01 | NOT_STARTED |
| GP-6.03 | Tenant onboarding & data export/deletion (DSAR) | 6 | GP-6.01 | NOT_STARTED |
| GP-6.04 | Production deployment on AWS (OD-004, OD-006, OD-008, OD-014), backups, DR drill | 6 (or earlier on owner request) | GP-1.24 | NOT_STARTED |
| GP-6.05 | External security review & penetration test; remediation | 6 | GP-6.01–6.04 | NOT_STARTED |
