---
paths:
  - "tests/**"
  - "**/*.test.ts"
  - "**/*.int.test.ts"
  - "**/*.spec.ts"
---

# Testing rules

Authoritative: `docs/TESTING_STRATEGY.md`, ADR-0013.

- Tests run inside Docker via `make test`; integration tests use the `docker-compose.test.yml` stack only.
- No live Claude or third-party calls in automated tests: use `FakeLlmProvider`, fake adapters, recorded fixtures. Live evals are manual and budget-capped.
- Deterministic: injected clock and ID generator; isolated data per test (unique tenant per test); no order dependence; no sleeps — poll with timeouts.
- Policy engine and task state machine: table-driven + property tests; target ≥ 95% branch coverage.
- New tenant tables must appear in the tenant-isolation suite (catalog-enumerated — assert it).
- Contract snapshot changes require a deliberate review; incompatible changes need a `schemaVersion` bump.
- Agent evals assert properties (schema validity, evidence coverage, constraint adherence), not exact wording.
- Never report tests as passing without running them; include the actual command and summary output.
