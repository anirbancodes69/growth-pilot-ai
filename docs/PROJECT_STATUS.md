# GrowthPilot AI — Project Status

**Last updated:** 2026-12-01 · **Authoritative for:** milestone progress, risk register, technical debt register

## Milestones

| Milestone | Phase | Status | Tasks done / total | Notes |
|---|---|---|---|---|
| M0 Foundation | 0 | COMPLETED | 8 / 8 | Docs, ADRs, Docker infra verified |
| M1 Core platform | 1 | COMPLETED | 24 / 24 | Merged into `develop`; CI passed 2026-11-30 (PR #11) |
| M2 MVP (v0.1.0) | 2 | IN_PROGRESS | 7 / 22 | Growth pipeline (ADR-0021). Steps 1–7 (GP-2.15–2.21) merged into `develop`; GP-2.22 in review. Order and status: [TASKS.md](TASKS.md#order-of-work); GP-2.02 blocked on OD-002 and GP-2.12 on OD-005 (both after the MVP) |
| M3 Sales workflows | 3 | NOT_STARTED | epics | Needs OD-003, OD-007, OD-011 |
| M4 Commercial workflows | 4 | NOT_STARTED | epics | |
| M5 Advanced autonomy | 5 | NOT_STARTED | epics | Needs OD-012 |
| M6 SaaS readiness | 6 | NOT_STARTED | epics | Needs OD-004, OD-006, OD-008, OD-010, OD-013, OD-014 |

## Phase 1 acceptance evidence

Criteria of [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md), shown with the `system_diagnostic`
agent. Observed locally on 2026-11-30 from fresh clones of `3cd15a1`; CI then passed on PR #11 and on
`develop`.
“MVP n” refers to [PRD.md](PRD.md) §5.

| Criterion | Evidence |
|---|---|
| MVP 1 authentication | `apps/api/src/auth/*.int.test.ts`; browser journeys |
| MVP 2 tenant creation and isolation | `tenants.int.test.ts`, `tenant-isolation.int.test.ts`; browser journey with a second workspace |
| MVP 3 agent registry | `agents.int.test.ts`, `registry.int.test.ts` (the diagnostic agent only) |
| MVP 4 task creation | `tasks.int.test.ts`; browser journeys (a diagnostic run) |
| MVP 8 events | `events.int.test.ts`; follow-ups in `runtime.int.test.ts` and the browser journeys |
| MVP 9 persistent state | Chaos test “application restart”; a full `docker compose down` and `up` of the development stack kept 3 tasks, 4 executions and 24 steps |
| MVP 10 execution history | `executions.int.test.ts`; browser journey |
| MVP 13 task recovery | Killed worker process in `runtime.int.test.ts`; chaos test “worker kill” |
| MVP 14 monitoring | `monitoring.int.test.ts`; browser journey |
| MVP 15 Docker execution | Fresh clone, no `.env`: all services healthy; `make test` passed |
| Redis flush survived | Chaos test “Redis wipe”; `runtime.int.test.ts` wiped queues |
| SEC-AC-1, 2 | `tenant-isolation.int.test.ts`, `isolation.int.test.ts`, role tests in `packages/db` |
| SEC-AC-3 | `route-access.int.test.ts` |
| SEC-AC-4 | `constraints.int.test.ts`, `tool-gateway.int.test.ts` |
| SEC-AC-5 | Policy property tests (`packages/policy`) |
| SEC-AC-8 | `make secrets-scan` (history) and `make scan-images` (the five images built here) |
| SEC-AC-9 | `make compose-lint`, `make prod-smoke` |

## Risk register

| ID | Risk | Likelihood | Impact | Mitigation | Owner | Status |
|---|---|---|---|---|---|---|
| R-01 | Third-party data providers' terms forbid storing results or commercial use | Medium | High | Verify before build (GP-2.02); ports allow provider swap; prefer providers permitting storage | Founder | Open |
| R-02 | Outreach violates jurisdiction rules or harms domain reputation | Medium | High | Policy engine rules, legal review (OD-007), separate sending domain, low caps, approvals default | Founder | Open |
| R-03 | Prompt injection via websites/emails triggers unwanted actions | Medium | High | Code-enforced policy, least-privilege tool sets, approvals, injection eval corpus | Engineering | Open |
| R-04 | Cross-tenant data leak | Low | Critical | RLS + composite FKs + tests; pen test before tenant #2 | Engineering | Open |
| R-05 | LLM cost per lead exceeds value | Medium | Medium | Tiering, caching, caps, measured in GP-2.12, anomaly detection | Founder | Open |
| R-06 | Lead quality too low to win clients | Medium | High | Evidence requirements, eval sets, operator overrides feed calibration | Founder | Open |
| R-07 | Over-engineering slows delivery for a solo operator | Medium | Medium | Modular monolith, deferred Temporal/K8s/Prometheus, diagnostic agent instead of framework-first | Engineering | Open |
| R-08 | Self-built orchestration has subtle recovery bugs | Medium | Medium | CAS state machine, chaos tests, Temporal revisit triggers | Engineering | Open |
| R-11 | Cross-tenant system jobs (relay, reaper) cannot use `SECURITY DEFINER` under forced RLS; a careless workaround would weaken isolation | Medium | High | Discovery role with column-limited read access (ADR-0020, GP-1.17) | Engineering | Closed |
| R-12 | Worker processes can read credentials tables (SR-01) | Low | High | Separate worker database role (GP-1.16, ADR-0019) | Engineering | Closed |
| R-13 | Real model calls can exceed a budget, or spend without one | Medium | Medium | Budgets enforced (GP-1.20). Tenant and agent budgets are unset by default and interrupted calls are not recorded: set budgets and a provider-side limit | Engineering | Mitigated |
| R-14 | A lost queue job leaves a task waiting until the reconciler exists | Low | Medium | Scheduler reconciler (GP-1.18) | Engineering | Closed |
| R-15 | The production file’s `postgres` and `redis` images have known, fixable HIGH and CRITICAL vulnerabilities (SR-31) | High if deployed | High | Move to current image versions (pgvector 0.8.7-pg17 and Redis 7.4.12 existed on 2026-11-30) and rescan before any deployment; prefer a managed database | Engineering | Open |
| R-17 | Real personal data is imported while it cannot be erased and has no retention period (SR-37) | Medium | High | Synthetic data only; imports off in production; decide OD-013 and build erasure first | Founder | Open |
| R-18 | A request not to be contacted is not recognised (other language or unusual wording, SR-38) | Medium | High | Rules lean towards suppressing; model as second check (GP-2.20); every message approved (DI-4); legal review (OD-007) | Engineering | Open |
| R-16 | CVE-2026-78661 in the Caddy binary has no fixed release (SR-32) | Low | Low | Accepted until 2027-01-15; upgrade when released, or the image scan fails again | Engineering | Accepted |
| R-09 | Gmail restricted scopes require costly verification for SaaS | High (for SaaS) | Medium | Single-tenant internal use first; evaluate alternatives in OD-003 | Founder | Open |
| R-10 | Model/API behaviour changes (model retirements, API drift) | Medium | Medium | Model IDs in config, provider interface, eval gates on version bumps | Engineering | Open |

## Technical debt register

| ID | Item | Introduced | Reason | Payback trigger | Status |
|---|---|---|---|---|---|
| TD-01 | Redis has no password in dev | Phase 0 | Loopback-only, isolated network; simpler local setup | Production requires one (done in GP-1.24) | Accepted |
| TD-02 | Application `make` targets were stubs | Phase 0 | All implemented by GP-1.09 | — | Closed |
| TD-03 | Infra image versions pinned by tag, not digest (toolbox base is digest-pinned) | Phase 0 | Readability in dev | Done for the production file (GP-1.24); development and test stay on tags | Accepted |
| TD-04 | Toolbox UID differs from Linux host/CI UID | GP-1.01 | Fixed in GP-1.05 via `HOST_UID`/`HOST_GID`; confirmed by a green run on a Linux GitHub runner 2026-11-29 | — | Closed |
| TD-05 | Typed linting pins TypeScript to 6.0.x (TS 7 available) | GP-1.01 | typescript-eslint supports TS < 6.1 only (ADR-0017) | When typescript-eslint supports TS 7 | Accepted |
| TD-06 | `@swc-node/register` uses `module.register()`, deprecated in Node 26 (warning DEP0205 in dev processes) | GP-1.02 | Needed for decorator metadata in dev watch mode; production runs compiled `dist` | When the loader moves to `module.registerHooks()`, or before a Node upgrade removes the API | Accepted |
| TD-07 | Traces come from hand-written spans only: no database, Redis or web-app instrumentation | GP-1.21 | ESM auto-instrumentation needs Node module hooks that were not evaluated | When a performance problem cannot be diagnosed from current spans | Accepted |
| TD-08 | The web development server runs on webpack while production builds use Turbopack | GP-1.22 | Turbopack does not resolve the `.js` import names of workspace sources | When Turbopack supports `extensionAlias`, or the packages stop needing it | Accepted |
| TD-10 | Pipeline changes for one tenant are serialised by one lock | GP-2.18 | Simplest way to make imports repeatable | When import volume makes requests wait | Accepted |
| TD-09 | Production resource limits are starting values, not measurements | GP-1.24 | No load data | Before the first deployment (GP-6.04) | Accepted |
