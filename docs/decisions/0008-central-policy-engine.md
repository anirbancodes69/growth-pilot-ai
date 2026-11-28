# ADR-0008: Central, deterministic policy engine and a single Tool Gateway

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Principles 7, 8, 11: external content is untrusted; all external actions must be controlled
centrally; approval must be configurable. Prompt instructions cannot enforce security.

## Decision
- All agent side effects go through the **Tool Gateway**, which calls the **Policy Engine** before
  executing any tool. Task creation (including agent-requested collaboration) is also policy-checked.
- The policy engine is a pure TypeScript module (`packages/policy`): input facts → `ALLOW | DENY |
  REQUIRE_APPROVAL` with reason codes; default **deny**; hard rules for financial, contractual,
  irreversible and sensitive actions that no configuration can relax.
- Every decision is persisted in `policy_decisions`.
Details: [../AUTONOMY_POLICY.md](../AUTONOMY_POLICY.md).

## Alternatives considered
- OPA/Rego or Cedar: strong, but adds a language and runtime; revisit if tenant-authored policies are needed (Phase 6+). The `ActionRequest`/`PolicyDecision` shape is compatible with moving to Cedar later.
- Per-agent checks in tool code: scattered, inconsistent, easy to bypass.

## Consequences
+ A successful prompt injection can at most *request* an action that policy denies or routes to a human.
+ Exhaustively unit-testable.
− Policy facts must be loaded by callers (budget, suppression, authorisation) — the gateway centralises that.
