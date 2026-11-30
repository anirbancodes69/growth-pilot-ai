# GrowthPilot AI — Documentation Index

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Owner:** Founder / Engineering Lead

This index lists every document, what it is authoritative for, and how documents relate.
When two documents disagree, the **authoritative** document wins and the other must be corrected
in the same change (see [Documentation rules](#documentation-rules)).

## Authority map

| Topic | Authoritative document | Notes |
|---|---|---|
| Product vision, positioning, principles | [PRODUCT.md](PRODUCT.md) | |
| Requirements & MVP acceptance criteria | [PRD.md](PRD.md) | Requirement IDs `FR-*`, `NFR-*` |
| Product-level roadmap (what & why) | [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md) | |
| Engineering phases, dependencies, exit criteria | [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) | |
| Task backlog (task IDs, status) | [TASKS.md](TASKS.md) | Only place task status is changed |
| Current state of development | [CURRENT.md](CURRENT.md) | |
| Milestone progress, risks, tech debt | [PROJECT_STATUS.md](PROJECT_STATUS.md) | |
| System architecture & components | [ARCHITECTURE.md](ARCHITECTURE.md) | |
| Production agent model | [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) | |
| Task/execution state machines | [AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md) | |
| Coordination, queues, events routing, loop prevention | [ORCHESTRATION.md](ORCHESTRATION.md) | |
| Memory categories | [AGENT_MEMORY.md](AGENT_MEMORY.md) | |
| Event types & envelope | [EVENT_CONTRACTS.md](EVENT_CONTRACTS.md) | |
| Tables, constraints, RLS | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) | |
| REST API conventions & resources | [API_DESIGN.md](API_DESIGN.md) | |
| Third-party integrations | [INTEGRATIONS.md](INTEGRATIONS.md) | |
| Autonomy levels & approval rules | [AUTONOMY_POLICY.md](AUTONOMY_POLICY.md) | |
| Security model & threat model | [SECURITY.md](SECURITY.md) | |
| Container hardening | [CONTAINER_SECURITY.md](CONTAINER_SECURITY.md) | |
| Docker services, networks, volumes | [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) | |
| Local developer workflow | [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) | |
| Deployment strategy | [DEPLOYMENT.md](DEPLOYMENT.md) | |
| Observability | [OBSERVABILITY.md](OBSERVABILITY.md) | |
| Testing | [TESTING_STRATEGY.md](TESTING_STRATEGY.md) | |
| Costs, budgets, model selection | [COST_MODEL.md](COST_MODEL.md) | |
| Decisions log (index of ADRs + open decisions) | [DECISIONS.md](DECISIONS.md) | Individual ADRs in [decisions/](decisions/) |
| Terminology | [GLOSSARY.md](GLOSSARY.md) | Terms used everywhere must match |
| Per-agent specifications | [agents/](agents/) | One file per production agent |
| Operational procedures | [runbooks/](runbooks/) | |
| Git workflow | [GIT_WORKFLOW.md](GIT_WORKFLOW.md) | Summary in [../CONTRIBUTING.md](../CONTRIBUTING.md) |
| Phase 1 step-by-step plan | [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | |
| Growth pipeline requirements and DI phase plan | [GROWTH_PIPELINE_PLAN.md](GROWTH_PIPELINE_PLAN.md) | Read before any DI phase; D1–D8 accepted 2026-11-30 |
| Growth pipeline audit (snapshot, 2026-11-30) | [audits/2026-11-30-growth-pipeline-audit.md](audits/2026-11-30-growth-pipeline-audit.md) | Not authoritative; findings C1–C19 |

## Status markers used in documents

Every design statement is one of:

- **DOCUMENTED** — designed, not built.
- **IMPLEMENTED** — code/config exists in the repository.
- **VERIFIED** — implemented and proven by an executed command or test (record which).

What is implemented so far (platform foundations only — no production agent) is listed in
[CURRENT.md](CURRENT.md). Anything not listed there is DOCUMENTED.

## Documentation rules

1. **Single source of truth.** A fact lives in its authoritative document; others link to it.
2. **Same-change updates.** A code change that alters documented behaviour updates the doc in the same PR.
3. **Versioning.** Each document carries a `Doc version` (semver: major = contract/semantic change,
   minor = new section, patch = clarification) and `Last reviewed` date. Git history is the change log.
4. **Decisions** that are hard to reverse get an ADR in [decisions/](decisions/) and a line in [DECISIONS.md](DECISIONS.md).
5. **No placeholders.** Do not commit empty documents or "TBD" sections without an owner and an open-decision ID.
6. **Terminology** must match [GLOSSARY.md](GLOSSARY.md). In particular never confuse
   *GrowthPilot production agents* (application code) with *Claude Code development subagents* (tooling).
