---
name: architecture-review
description: Review a proposed design, ADR, or significant change in GrowthPilot AI against the documented architecture, product principles and security boundaries. Use before starting a task that introduces a new module, table, event, tool, integration, service or dependency, or when a change might contradict docs/.
---

# Architecture review (GrowthPilot development skill)

This is a development aid for Claude Code. It is not a GrowthPilot production agent.

## Inputs
The proposal (task ID, diff, or description). If none given, review the current branch diff against `develop`.

## Procedure
1. Read `docs/README.md` (authority map), then the authoritative docs touched by the proposal
   (typically ARCHITECTURE, AGENT_ARCHITECTURE, ORCHESTRATION, DATABASE_DESIGN, EVENT_CONTRACTS, AUTONOMY_POLICY, SECURITY) and `docs/DECISIONS.md`.
2. Check against the 15 product principles in `docs/PRODUCT.md` §6. For each principle the change touches, state "upholds / violates / n.a." with a reason.
3. Check boundaries:
   - Module ownership: no cross-module table access; contracts in `packages/contracts`.
   - PostgreSQL is source of truth; Redis transport only.
   - Tenant isolation: tenant_id, composite FKs, RLS for new tables.
   - Side effects only via Tool Gateway + Policy Engine; hard rules intact.
   - Events: single producer, versioned, idempotent consumers, outbox in same transaction.
   - Docker-first: runs in containers; no host runtimes.
4. Check for unnecessary complexity: new service/dependency/infrastructure justified? Simpler option inside current architecture?
5. Check whether an ADR is required (hard to reverse) or an existing ADR is contradicted (needs superseding ADR).
6. Check documentation impact: which docs must change in the same PR.

## Output
- Verdict: APPROVE / APPROVE WITH CHANGES / REJECT.
- Findings ranked by severity (blocking, should-fix, nit), each with doc reference.
- Required ADRs and doc updates.
- Open questions for the owner (only genuine decisions).
