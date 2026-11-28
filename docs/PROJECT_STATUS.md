# GrowthPilot AI — Project Status

**Last updated:** 2026-11-29 · **Authoritative for:** milestone progress, risk register, technical debt register

## Milestones

| Milestone | Phase | Status | Tasks done / total | Notes |
|---|---|---|---|---|
| M0 Foundation | 0 | COMPLETED | 8 / 8 | Docs, ADRs, Docker infra verified |
| M1 Core platform | 1 | IN_PROGRESS | 1 / 24 | GP-1.01 done (in review); GP-1.02–1.04 READY; OD-001 resolved (ADR-0016) |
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
| R-09 | Gmail restricted scopes require costly verification for SaaS | High (for SaaS) | Medium | Single-tenant internal use first; evaluate alternatives in OD-003 | Founder | Open |
| R-10 | Model/API behaviour changes (model retirements, API drift) | Medium | Medium | Model IDs in config, provider interface, eval gates on version bumps | Engineering | Open |

## Technical debt register

| ID | Item | Introduced | Reason | Payback trigger | Status |
|---|---|---|---|---|---|
| TD-01 | Redis has no password in dev | Phase 0 | Loopback-only, isolated network; simpler local setup | Required in GP-1.24 (prod) | Accepted |
| TD-02 | Remaining application `make` targets (`migrate`, `seed`, `test`) are stubs | Phase 0 | No code yet; they fail loudly (exit 2). `lint`/`typecheck` paid back in GP-1.01 | GP-1.05, GP-1.06, GP-1.09 | Accepted |
| TD-03 | Infra image versions pinned by tag, not digest (toolbox base is digest-pinned) | Phase 0 | Readability in dev | Digests for production in GP-1.24 | Accepted |
| TD-04 | Toolbox runs as UID 1000; on Linux hosts/CI runners with another UID, writes into the bind mount may fail | GP-1.01 | macOS Docker Desktop (owner's setup) maps ownership transparently | GP-1.05 (CI runners commonly use UID 1001) | Accepted |
| TD-05 | Typed linting pins TypeScript to 6.0.x (TS 7 available) | GP-1.01 | typescript-eslint supports TS < 6.1 only (ADR-0017) | When typescript-eslint supports TS 7 | Accepted |
