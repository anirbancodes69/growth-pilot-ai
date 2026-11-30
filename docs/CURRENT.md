# GrowthPilot AI — Current Development State

**Last updated:** 2026-12-01 · **Current phase:** Phase 2 (Growth Pipeline, MVP) — in progress; GP-2.15 to GP-2.19 in review

## Where we are

Phase 1 is complete and merged into `develop`. On 2026-11-30 the owner accepted the growth pipeline
decisions D1–D8: the MVP is now that pipeline, evidence first
([ADR-0021](decisions/0021-evidence-first-growth-pipeline.md)). DI-0 and the first part of DI-1 are
implemented on `feature/GP-2.15-2.19-evidence-foundation` (PR #14 into `develop`, awaiting review): **prospects and conversations can be
imported, and opt-outs are recorded. No agent reads them yet, and nothing can send a message.**

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Business agent specs (8) | DOCUMENTED — no business agent implemented |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-30 |
| `api` | Health; accounts; tenants and roles; agent registry and settings; workflow runs, tasks and executions; approvals; usage; monitoring; **campaigns, prospects, conversations, messages and suppressions** |
| `agent-runtime` | Executes tasks: checkpoints, retries, recovery, policy-checked tools, budgets; routes events; can start a chain from an imported event and commit an agent's domain writes (no business agent uses either yet) |
| `scheduler` | One leader: event relay, lease reaper, reconcilers, approval expiry, schedules (no API creates them), alerts, retention |
| `web` | Operator console for the platform. **No pipeline screens** (GP-2.21, DI-5), tenant settings, usage reports or members |
| Opt-out | Rules recognise English requests when a message is stored and suppress the sender. **The policy engine does not read the suppression list yet**: it still refuses every recipient |
| Model | Simulated by default. The Claude API provider is implemented and tested against a stub; **it has never called the real API** |
| Spending limits | Enforced per execution and run; agent-daily and tenant-monthly budgets are **unset by default** |
| Tracing | Optional (`make observability`); hand-written spans only |
| Database | Identity, execution and pipeline tables with forced row-level security. Evidence claims have a table and no writer. Pipeline records **cannot be deleted** (synthetic data only) |
| Production | Compose draft with TLS proxy, verified locally (`make prod-smoke`); **nothing deployed**; third-party images need updating first (SR-31) |
| Tests | Local, 2026-11-30: from a fresh clone of `6d2035f`, `make lint`, `make typecheck` and `make test` (1201) passed; `make secrets-scan` passed. With the same content before committing: `make contracts-check`, `make config`, `make compose-lint`, `make images`, `make test-e2e` (9), `make prod-smoke` and `make test-chaos` passed, and `make up` upgraded an existing development database to migration `0020`. Not run: `make scan-images` |
| CI | Passed on `develop` after PRs #11 and #13. For this branch, see the checks on PR #14 |

## Next

1. Review of this branch.
2. **GP-2.20:** the `engagement` agent extracts evidence from a reply and verifies every quote.
3. GP-2.21 (evidence review and screen) and GP-2.22 (datasets and DI-1 scenarios).

Open decisions that matter later: **OD-013** (retention, before any real data), **OD-005** (budget,
before real model calls), **OD-003**, **OD-007** and **OD-011** (before real mail), **OD-002** and
**OD-009** (before automated discovery) ([DECISIONS.md](DECISIONS.md)).

## Known gaps to close

- Before any real person's data: retention and erasure (SR-37, OD-013); read-only role access (SR-39).
- Before real sending: opt-out coverage (SR-38), the send-time suppression check (audit C8), legal review.
- Before any deployment: update the production `postgres` and `redis` images (SR-31, R-15).
- Before real model use: tenant budgets, a provider-side limit, SR-18 and SR-29.

Open security findings are listed in [SECURITY.md](SECURITY.md) §15.

## Branch state

- `develop` (`a4c1d10`) contains Phase 0, Phase 1 and the growth pipeline plan.
- `feature/GP-2.15-2.19-evidence-foundation`: pushed; PR #14 open.
