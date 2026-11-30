# GrowthPilot AI — Project Status

**Last updated:** 2026-11-30 · **Authoritative for:** milestone progress, risk register, technical debt register

## Milestones

| Milestone | Phase | Status | Tasks done / total | Notes |
|---|---|---|---|---|
| M0 Foundation | 0 | COMPLETED | 8 / 8 | Docs, ADRs, Docker infra verified |
| M1 Core platform | 1 | IN_PROGRESS | 21 / 24 | GP-1.01–1.16 merged; GP-1.17–1.21 on a feature branch; GP-1.22 and 1.24 READY |
| M2 MVP (v0.1.0) | 2 | NOT_STARTED | 0 / 14 | GP-2.02 blocked on OD-002; GP-2.12 on OD-005 |
| M3 Sales workflows | 3 | NOT_STARTED | epics | Needs OD-003, OD-007, OD-011 |
| M4 Commercial workflows | 4 | NOT_STARTED | epics | |
| M5 Advanced autonomy | 5 | NOT_STARTED | epics | Needs OD-012 |
| M6 SaaS readiness | 6 | NOT_STARTED | epics | Needs OD-004, OD-006, OD-008, OD-010, OD-013, OD-014 |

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
| R-09 | Gmail restricted scopes require costly verification for SaaS | High (for SaaS) | Medium | Single-tenant internal use first; evaluate alternatives in OD-003 | Founder | Open |
| R-10 | Model/API behaviour changes (model retirements, API drift) | Medium | Medium | Model IDs in config, provider interface, eval gates on version bumps | Engineering | Open |

## Technical debt register

| ID | Item | Introduced | Reason | Payback trigger | Status |
|---|---|---|---|---|---|
| TD-01 | Redis has no password in dev | Phase 0 | Loopback-only, isolated network; simpler local setup | Required in GP-1.24 (prod) | Accepted |
| TD-02 | Application `make` targets were stubs | Phase 0 | All implemented by GP-1.09 | — | Closed |
| TD-03 | Infra image versions pinned by tag, not digest (toolbox base is digest-pinned) | Phase 0 | Readability in dev | Digests for production in GP-1.24 | Accepted |
| TD-04 | Toolbox UID differs from Linux host/CI UID | GP-1.01 | Fixed in GP-1.05 via `HOST_UID`/`HOST_GID`; confirmed by a green run on a Linux GitHub runner 2026-11-29 | — | Closed |
| TD-05 | Typed linting pins TypeScript to 6.0.x (TS 7 available) | GP-1.01 | typescript-eslint supports TS < 6.1 only (ADR-0017) | When typescript-eslint supports TS 7 | Accepted |
| TD-06 | `@swc-node/register` uses `module.register()`, deprecated in Node 26 (warning DEP0205 in dev processes) | GP-1.02 | Needed for decorator metadata in dev watch mode; production runs compiled `dist` | When the loader moves to `module.registerHooks()`, or before a Node upgrade removes the API | Accepted |
| TD-07 | Traces come from hand-written spans only: no database, Redis or web-app instrumentation | GP-1.21 | ESM auto-instrumentation needs Node module hooks that were not evaluated | When a performance problem cannot be diagnosed from current spans | Accepted |
