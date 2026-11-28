---
name: test-plan
description: Design the test plan for a GrowthPilot AI task or feature — which unit, integration, contract, e2e, agent-evaluation and recovery tests are needed and what each asserts. Use when planning a task or when a review finds missing coverage.
---

# Test plan (GrowthPilot development skill)

Development aid only. Authoritative: `docs/TESTING_STRATEGY.md`, `.claude/rules/testing.md`.

## Procedure
1. List the behaviours from the task's acceptance criteria and the requirements it references (FR/NFR/SEC-AC).
2. For each behaviour choose the lowest test level that proves it:
   - Pure logic → unit (table-driven; property tests for invariants like "policy never escalates").
   - DB, RLS, queues, transactions, recovery → integration on the test Compose stack.
   - Schemas crossing boundaries → contract snapshots + compatibility check.
   - Operator journeys → Playwright e2e.
   - Agent quality/safety → evaluation dataset with deterministic graders first.
   - Crash/restart behaviour → recovery/chaos tests.
3. Always include negative cases: wrong tenant, missing permission, invalid input, duplicate delivery, retry exhaustion, cancellation, budget exhaustion, injected content.
4. Define fixtures/fakes needed (FakeLlmProvider scripts, fake adapters, recorded responses) — no live calls.
5. Note determinism controls (clock, IDs, unique tenants).

## Output
A table: behaviour → test level → test name → assertion → fixtures, plus the exact `make` commands that will run them.
