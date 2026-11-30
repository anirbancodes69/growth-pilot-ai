# GrowthPilot AI — Development Roadmap

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Authoritative for:** phases, objectives, dependencies, acceptance & exit criteria, risks

Related: [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md) · [TASKS.md](TASKS.md) · [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) · [PRD.md](PRD.md) §5

No completion dates are committed. Phases are sequenced by dependency; a phase starts when the
previous phase's exit criteria are met (small overlaps allowed when dependencies permit).

```mermaid
flowchart LR
  P0[Phase 0 Foundation] --> P1[Phase 1 Core platform]
  P1 --> P2[Phase 2 Growth pipeline · MVP]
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

## Phase 1 — Core Platform ✅ (COMPLETED 2026-11-30)

Exit criteria demonstrated locally and in CI on 2026-11-30; evidence in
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

## Phase 2 — Growth Pipeline (MVP)

Re-sequenced on 2026-11-30 ([ADR-0021](decisions/0021-evidence-first-growth-pipeline.md)). The DI
phases, their rules and scenarios are in [GROWTH_PIPELINE_PLAN.md](GROWTH_PIPELINE_PLAN.md) §6.

| Aspect | Content |
|---|---|
| Objectives | Evidence from conversations, buying intent and hypotheses; outreach drafted, approved and sent through fake or Mailpit adapters; reporting. Then automated discovery |
| Dependencies | Phase 1; D1–D8 answered. Automated discovery also needs OD-002, OD-009 and, for live runs, OD-005 |
| Tasks | GP-2.15 (DI-0), GP-2.16–2.22 (DI-1); DI-2 to DI-6 are broken down when the previous phase is IN_REVIEW; automated discovery (DI-D) is GP-2.01–2.12; release GP-2.13–2.14 |
| Acceptance | MVP criteria of [PRD.md](PRD.md) §5; automated discovery: §5.1 |
| Testing | Extraction and injection datasets; the eleven end-to-end scenarios; chaos. Discovery: agent eval baselines, injection corpus (SEC-AC-6), SSRF suite (SEC-AC-7) |
| Deliverables | Pipeline records and API, Engagement and Outreach agents, evidence review and pipeline screens, release v0.1.0. Later: Prospecting, Website Audit, Lead Qualification, web-inspector, provider adapters |
| Risks | Fabricated or misread evidence (quote verification, human review); missed opt-outs (deterministic check, second check at send); personal data before retention is decided (synthetic data only); discovery provider terms (verify first) |
| Exit criteria | MVP acceptance suite green; the owner has reviewed evidence from the pipeline and rated its usefulness |

## Phase 3 — Sales Workflows

Campaigns, suppression, conversations, drafting and the approval experience are now built in Phase 2.
What remains here is real sending and reading.

| Aspect | Content |
|---|---|
| Objectives | Compliant outreach and reply handling over a real mailbox |
| Dependencies | Phase 2; OD-003, OD-007, OD-011 |
| Tasks | GP-3.01 – GP-3.07 (re-scoped when Phase 2 is IN_REVIEW) |
| Acceptance | Operator approves drafts; authorised campaign sends within caps/windows in a real mailbox trial; replies arrive and are classified; unsubscribes suppressed immediately; no send without policy ALLOW |
| Testing | Policy tests for jurisdiction rules; suppression e2e; injection emails; deliverability checklist |
| Deliverables | Email integration, jurisdiction profiles, deliverability setup, SSE |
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
