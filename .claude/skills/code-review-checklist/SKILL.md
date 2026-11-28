---
name: code-review-checklist
description: Review GrowthPilot AI code changes against the project's standards (correctness, contracts, tenancy, policy, tests, Docker, docs). Use before opening or merging a PR; complements the built-in /code-review.
---

# Code review checklist (GrowthPilot development skill)

Development aid only — not a production agent.

## Scope
Default: `git diff develop...HEAD` plus uncommitted changes. Read every changed file fully (not only the hunk).

## Checklist
**Correctness**
- Logic matches acceptance criteria in `docs/TASKS.md`; edge cases (empty, duplicates, concurrency, retries) handled.
- State transitions use CAS; no lost updates; idempotency keys where side effects or creation happen.
- Errors classified retryable/non-retryable; nothing swallowed.

**Contracts & types**
- Zod at every boundary; no `any`; types derived from schemas; event/API changes versioned with snapshots updated deliberately.

**Tenancy & security**
- Tenant-scoped data accessed only via `withTenant`; new tables have RLS + composite FKs.
- Side effects only via Tool Gateway; no direct `fetch`/DB/queue from agent code.
- External content treated as untrusted; no secrets/PII in logs, prompts, events.

**Production agents** (if touched)
- Version bumped for behaviour changes; evidence references enforced; model IDs from config; refusal handled.

**Tests**
- Required tests exist and are meaningful (would fail without the change); run `make test` and read the output.

**Docker**
- Changes follow `.claude/rules/docker.md`; validated with `/docker-validation`.

**Docs & hygiene**
- Authoritative docs, TASKS status, CURRENT, CHANGELOG updated; no generated files, no stray debug code; dependencies justified.

## Output
Findings ordered by severity (blocking / should-fix / nit) with `file:line`, why it matters, and a concrete fix. State explicitly which checks you ran (commands) versus inspected by reading.
