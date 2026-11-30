# GrowthPilot AI — Development Roadmap

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Authoritative for:** phases, objectives, dependencies, acceptance & exit criteria, risks

Related: [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md) · [TASKS.md](TASKS.md) · [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) · [PRD.md](PRD.md) §5

No completion dates are committed. Phases are sequenced by dependency; a phase starts when the
previous phase's exit criteria are met (small overlaps allowed when dependencies permit).

```mermaid
flowchart LR
  P0[Phase 0 Foundation] --> P1[Phase 1 Core platform]
  P1 --> P2[Phase 2 First agents · MVP]
  P2 --> P3[Phase 3 Sales workflows]
  P3 --> P4[Phase 4 Commercial workflows]
  P4 --> P5[Phase 5 Advanced autonomy]
  P5 --> P6[Phase 6 SaaS readiness]
  P1 -. GP-1.24 prod images .-> P6
```

## Phase 0 — Foundation ✅ (COMPLETED 2026-11-28)

| Aspect | Content |
|---|---|
| Objectives | Product definition, architecture, standards, Docker-first infrastructure, roadmap |
| Dependencies | — |
| Tasks | GP-0.01 – GP-0.08 |
| Acceptance | All required documents populated and consistent; dev/test infrastructure verified; initial commits on `main` |
| Testing | Docker infrastructure verification (health, pgvector, auth, persistence, test stack) — executed |
| Deliverables | `docs/`, `CLAUDE.md`, `.claude/`, Compose files, Makefile, hygiene files |
| Risks | Over-specification before feedback → mitigated by reversible ADRs and open decisions |
| Exit criteria | Owner reviews foundation and resolves OD-001 — done 2026-11-28 (ADR-0016) |

## Phase 1 — Core Platform (implemented, awaiting review)

Exit criteria demonstrated locally on 2026-11-30, except CI for the last tasks; evidence in
[PROJECT_STATUS.md](PROJECT_STATUS.md).

| Aspect | Content |
|---|---|
| Objectives | A secure, observable control plane that can register, run, recover and govern *any* agent |
| Dependencies | Phase 0; OD-001 (auth) — resolved, ADR-0016 |
| Tasks | GP-1.01 – GP-1.24 (critical path: 1.01 → 1.04 → 1.05 → 1.06 → 1.07 → 1.11 → 1.12/1.13 → 1.14 → 1.15 → 1.16 → 1.17 → 1.18 → 1.23) |
| Acceptance | MVP criteria 1–4, 8 (Phase 1 events), 9, 10, 13, 14, 15 demonstrated with the `system_diagnostic` agent |
| Testing | Unit (policy, state machine ≥ 95% branches), integration (RLS on all tables, recovery, idempotency, budgets), contract, Playwright journeys, chaos (kill worker, flush Redis) |
| Deliverables | Monorepo, app containers with hot reload, migrations, auth, tenants/RBAC, registry, agent SDK, task service, runtime, outbox/events, policy engine, approvals, budgets, observability baseline, operator UI, CI |
| Risks | Building too much framework before a real agent exists (mitigate: diagnostic agent exercises every path; keep SDK minimal); RLS + pooling bugs (mitigate: dedicated tests); macOS bind-mount performance |
| Exit criteria | Fresh clone → `docker compose up --build -d` → healthy full stack; `make test` green in CI; diagnostic run survives worker kill and Redis flush; SEC-AC-1–5, 8, 9 pass |

## Phase 2 — First Working Agents (MVP)

| Aspect | Content |
|---|---|
| Objectives | Prospecting, Website Audit and Lead Qualification agents producing evidence-backed, reviewable leads |
| Dependencies | Phase 1; OD-002 (providers), OD-009 (audit engine), OD-005 (budget for live runs) |
| Tasks | GP-2.01 – GP-2.14 |
| Acceptance | **All 15 MVP criteria (PRD §5).** "A user can create a prospecting task, discover businesses, analyse websites, qualify leads and review the results." |
| Testing | Agent eval datasets with baselines; injection corpus (SEC-AC-6); SSRF suite (SEC-AC-7); MVP acceptance e2e; chaos |
| Deliverables | Three production agents v1, web-inspector, provider adapters, CRM schema, review UI, measured cost per lead, release v0.1.0 |
| Risks | Provider terms forbid storing results (mitigate: verify first, ports allow swap); lead quality too low (mitigate: eval sets, operator overrides as feedback); cost per lead higher than expected (mitigate: tiering, caching, caps) |
| Exit criteria | MVP acceptance suite green; ≥ 1 real prospecting run reviewed by the owner with usefulness rated; cost per qualified lead measured and within owner budget |

## Phase 3 — Sales Workflows

| Aspect | Content |
|---|---|
| Objectives | Approved, compliant outreach and reply handling |
| Dependencies | Phase 2; OD-003, OD-007, OD-011 |
| Tasks | GP-3.01 – GP-3.07 (broken down when Phase 2 is IN_REVIEW) |
| Acceptance | Operator approves drafts; authorised campaign sends within caps/windows to Mailpit in dev and real mailbox in prod-trial; replies classified; unsubscribes suppressed immediately; no send without policy ALLOW |
| Testing | Policy tests for jurisdiction rules; suppression e2e; injection emails; deliverability checklist |
| Deliverables | Email integration, suppression, campaigns + L2 authorisation, Outreach & Engagement agents, approval UX, SSE |
| Risks | Legal/compliance (gate on OD-007); domain reputation (separate domain, warm-up, low caps); OAuth verification limits |
| Exit criteria | First real campaign run with zero policy violations; complaint rate tracked; owner sign-off |

## Phase 4 — Commercial Workflows

| Aspect | Content |
|---|---|
| Objectives | Proposals and analytics closing the loop to revenue |
| Dependencies | Phase 3 data |
| Tasks | GP-4.01 – GP-4.05 |
| Acceptance | Proposal drafted from a real opportunity using pricing engine; owner-only send approval; dashboard shows cost per qualified lead / meeting / won deal |
| Testing | Pricing engine unit tests (100% policy compliance); proposal rubric evals; analytics query correctness tests |
| Deliverables | Pricing policies, deals/proposals, Proposal and Growth Analyst agents, revenue tracking |
| Risks | Pricing errors (deterministic engine + approvals); misleading analytics on small samples (minimum sample guards) |
| Exit criteria | ≥ 1 proposal sent via the system; first Growth Analyst report reviewed |

## Phase 5 — Advanced Autonomy

| Aspect | Content |
|---|---|
| Objectives | Scheduled operation, controlled feedback loops, L3 autonomy (flagged), semantic memory, cost optimisation, Market Intelligence |
| Dependencies | Phase 4; OD-012 |
| Tasks | GP-5.01 – GP-5.05 |
| Acceptance | Weekly autonomous cycle (market scan → prospecting → audit → qualification → drafts) runs without manual initiation within budgets; feedback changes auditable and reversible |
| Testing | Long-running soak tests; autonomy policy property tests at L3; retrieval quality evals |
| Risks | Runaway autonomy/cost (budgets, auto-pause, anomaly detection); feedback drift (bounded changes + rollback) |
| Exit criteria | Four consecutive weekly cycles with no budget breach or policy incident |

## Phase 6 — SaaS Readiness

| Aspect | Content |
|---|---|
| Objectives | Safe multi-tenant commercial operation |
| Dependencies | Phase 5 (production deployment GP-6.04 may be pulled earlier on owner request) |
| Tasks | GP-6.01 – GP-6.05 |
| Acceptance | Commercialisation gates in [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md) met |
| Testing | Pen test, cross-tenant tests at scale, DR drill, load test |
| Deliverables | Hardening, MFA, billing, onboarding, DSAR tooling, AWS production with backups/DR, security review |
| Risks | Abuse by tenants; compliance across jurisdictions; operational load for a solo operator |
| Exit criteria | Pen test findings remediated; restore drill passed; first external tenant onboarded |
