# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · Versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Changed
- Opt-out rules no longer suppress a sender who only describes removing their name from a system (SR-45).
- The MVP is now the growth pipeline, built evidence first; automated discovery follows it (ADR-0021, decisions D1–D8).
- `system_diagnostic` 1.3.0: the entity types its task request accepts include `evidence_claim`.

### Added
- GP-2.22: evaluation datasets, graders and a harness for the `engagement` agent (`tests/evaluation`), the DI-1 scenarios and an injection corpus run through the production pipeline and policy engine, all with scripted models.
- GP-2.21: evidence review — `GET /conversations/{id}/claims`, confirm and reject routes (audited; migration `0022`), and console screens listing conversations and showing messages beside their evidence, with praise and hypothetical interest kept apart and each quote traceable in its message. Conversation responses carry contact and company names.
- GP-2.20: the `engagement` agent records evidence from each imported reply. A claim is stored, unverified, only if it quotes the sender's own words exactly; a stated opt-out the rules missed suppresses the sender; `EVIDENCE_EXTRACTED` (migration `0021`). Tested with a fake model only. While no model is configured, these tasks wait in the queue.
- GP-2.19: opt-outs are recognised by rules when an inbound message is stored and suppress the sender in the same transaction; `suppression_list` (add-only), `POST`/`GET /suppressions` and `CONTACT_SUPPRESSED`. English only. Nothing can send yet, and the policy engine does not read the list until sending is built.
- GP-2.18: `@growthpilot/pipeline` and the API to create campaigns and to import prospects, conversations and messages, repeatably; `REPLY_RECEIVED` once per inbound message; the `pipeline:manage` permission; a per-tenant import limit; imports off in production unless `PIPELINE_IMPORT_ENABLED=true`.
- GP-2.17: pipeline tables with forced row-level security (migrations `0018`, `0019`); messages and suppression entries cannot be changed by applications, and only an agent can create evidence claims.
- GP-2.16: event subscriptions can start a chain from events no task caused; entity types can be added without new event versions; agents can register domain writes committed with their success (ADR-0022). The worker database role can publish only events caused by a task (migration `0020`).
- Input containing half a surrogate pair is refused.
- Growth pipeline plan (requirements and DI phases, documentation only) and the audit of the platform it builds on.
- Security review fixes (GP-1.22 to 1.24): input nested beyond 64 levels is rejected instead of causing a server error, and the production console no longer forwards API requests.
- GP-1.24: production images run on a distroless Node base (uid 65532, no shell), and `make scan-images` scans them for fixable high and critical vulnerabilities and secrets in CI (Trivy 0.76.2, offline scanning).
- GP-1.24: `docker-compose.prod.yml` with a Caddy TLS proxy (HSTS), production images only, read-only non-root containers with limits, secret files, a Redis password and isolated networks; `make compose-lint`, `make prod-up` and `make prod-smoke`.
- GP-1.24: a per-tenant limit on starting tasks, runs and retries; the diagnostic agent is off for people in production unless `DIAGNOSTIC_AGENTS_ENABLED=true`; the NUL character is refused as input; session cookies carry the `__Host-` prefix over HTTPS (existing sessions end).
- GP-1.23: `system_diagnostic` 1.2.0 with a flaky tool (`toolFailures`), chaos tests that kill the worker, wipe and restart Redis and restart the application containers of the production images (`make test-chaos`), and a nightly workflow that runs them.
- GP-1.22: operator console — sign-in and workspace creation, diagnostic runs with their task graph, tasks and executions (steps, tool calls, policy decisions, tokens, cost), approvals inbox, dead letters, agent settings and health; `GET /executions/{id}` and `/steps`; task responses carry parent, depth and last error; per-request Content-Security-Policy and a same-origin API proxy.
- Security review fix (GP-1.17 to 1.21): a task chain outside any workflow run holds at most 100 tasks.
- GP-1.21: one trace per workflow run across API, queues, events and follow-ups (`make observability` for a local collector and Jaeger), trace IDs in logs and executions, `GET /monitoring/agents` and `/monitoring/queues` with alerts, and automatic pause of an agent whose executions mostly fail, resumable only by a person.
- GP-1.20: price book with provenance, reservation of every model call against execution, run, agent-day and tenant-month budgets, per-attempt usage records (including refusal fallbacks), `BUDGET_THRESHOLD_REACHED` events and `GET /usage`.
- GP-1.18: scheduler with leader election, lease reaper, task and event reconcilers (work survives a wiped Redis), approval expiry, cron schedules and retention purging; the worker role can no longer change what a schedule runs (SR-15).
- GP-1.19: approval inbox, approve and reject endpoints (owners only for financial, contractual and irreversible actions), resumption or cancellation of the waiting task, and `APPROVAL_REQUESTED`/`APPROVAL_RESOLVED` events; a reused tool call ID with different input is refused (SR-16).
- GP-1.17: transactional outbox, relay (in the scheduler) and event router creating one task per subscription; `tasks.request` for agent-requested follow-ups with depth, cycle and task-count guards (policy version 1.1.0); a `growthpilot_system` role that can only find work across tenants (ADR-0020); diagnostic agent 1.1.0.
- GP-1.16: agent runtime — per-agent queue consumers, leased and fenced execution with checkpoints and resumption, retries, dead-lettering, timeouts, cancellation, graceful hand-over and crash recovery; separate least-privilege worker database role (ADR-0019, closes SR-01).
- GP-1.15: deterministic policy engine (`@growthpilot/policy`) with exhaustive tests, and the Tool Gateway: validation, recorded decisions, at-most-once execution, approval requests bound to the payload, and re-evaluation before any repeat.
- GP-1.14: workflow runs and tasks — creation with schema validation, required idempotency keys, dedupe and loop guards, state machine, cancel (transitive) and manual retry, listing with cursors, and BullMQ dispatch.
- GP-1.13: agent registry (`@growthpilot/control-plane`) with immutable versions, agent list/detail/version and tenant configuration endpoints, and the `system_diagnostic` agent (`@growthpilot/agents`).
- GP-1.12: `@growthpilot/agent-sdk` — agent and tool definitions, resumable agent loop, Claude API provider (official SDK) and scripted fake provider, structured-output schema checks and untrusted-content wrapper.
- Security review fixes (GP-1.12 to 1.16): the worker role can no longer create already-answered approvals or audit entries attributed to a person (migration `0008`); malformed queue jobs are discarded instead of retried forever.
- Security review fixes: the read-only database role can no longer read credentials or sessions; approval payloads and tool-call inputs can no longer be rewritten.
- GP-1.11: agent registry, workflow, task, execution, policy, approval, event, usage and schedule tables with forced row-level security, database-enforced invariants and least-privilege grants.
- GP-1.09: tenant creation and profile endpoints, role permission matrix, per-request tenant authorisation from `X-Tenant-Id` or the active tenant, session rotation, and `make seed`.
- GP-1.08: email/password authentication (argon2id), server-side sessions, CSRF and origin protection, per-address and per-account rate limits, audit entries, problem+json errors, and fail-closed route access. Error logging now serialises an allow-list of fields so query parameters cannot reach logs.
- GP-1.07: identity tables (`tenants`, `users`, `memberships`, `sessions`, `audit_logs`, `idempotency_keys`) with forced row-level security, user-scoped read policies (ADR-0018), and catalog-driven isolation tests covering every tenant table.
- GP-1.10: `@growthpilot/contracts` — shared domain vocabularies, versioned event envelope and approval events, task/workflow DTOs, problem-details schema, JSON Schema snapshots and a breaking-change check (`make contracts-check`, run in CI).
- GP-1.06: `@growthpilot/db` with Drizzle migrations, bootstrap of least-privilege database roles, `app.apply_tenant_isolation` RLS template, `withTenant`, one-off `migrate` service, migration readiness check, and tenant-isolation integration tests.
- GP-1.03: Next.js + Tailwind web shell with API status and health route, hot-reloading `web` service, production image, and Playwright smoke tests (`make test-e2e`).
- GP-1.02: NestJS `api` with `/health/live` and `/health/ready`, `agent-runtime` and `scheduler` processes with heartbeat health and graceful shutdown (`@growthpilot/platform`), hot-reloading Compose services, hardened multi-stage production image and `make images`.
- GP-1.05: single Vitest entry point (unit/integration/contract), offline `test-runner` stack behind `make test`, `@growthpilot/testing` helpers, GitHub Actions CI, gitleaks and actionlint targets, Linux UID support.
- GP-1.04: fail-fast environment loader (`@growthpilot/config/env`); redacting JSON logger, typed error hierarchy with `retryable`, injectable clock and exact micro-unit money helpers in `@growthpilot/shared`.
- GP-1.01: pnpm 12 + Turborepo monorepo, strict TypeScript 6.0 base config and type-aware ESLint 10 / Prettier presets (`@growthpilot/config`), import-boundary rules, `toolbox` container (Node 26.13.1 LTS) with `make install`, `lint`, `format`, `typecheck`, `test-unit`, `tools-shell`.
- `@growthpilot/shared`: monotonic UUIDv7 generator (RFC 9562) with unit tests.
- ADR-0016 (first-party session authentication, resolves OD-001) and ADR-0017 (toolchain versions).
- Phase 0 foundation: product definition, PRD, product and development roadmaps.
- Architecture documentation: system, production agents, lifecycle, orchestration, memory, event
  contracts, database design, API design, integrations, autonomy policy, security, container security,
  observability, testing strategy, cost model, deployment, local development.
- Specifications for the eight production agents.
- Architecture Decision Records 0001–0015 and open-decision log.
- Engineering backlog (Phase 1 detailed, Phase 2 tasks, Phases 3–6 epics), current state and project status.
- Runbooks: local troubleshooting, stuck/dead-lettered tasks, cost spike, provider outage, security incident, backup/restore.
- Docker development environment (PostgreSQL 17 + pgvector 0.8.1, Redis 7.4.6, Mailpit 1.27) and isolated test environment; Makefile command interface.
- Repository hygiene: `.gitignore`, `.gitattributes`, `.editorconfig`, `.dockerignore`, `.env.example`.
- Claude Code development configuration: `CLAUDE.md`, scoped rules, development skills, development subagents.
