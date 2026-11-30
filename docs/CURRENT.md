# GrowthPilot AI — Current Development State

**Last updated:** 2026-11-30 · **Current phase:** Phase 1 (Core Platform) — implemented, awaiting review (23 tasks completed, GP-1.23 in review)

## Where we are

Phase 0 and GP-1.01 to GP-1.21 are merged into `develop` (PRs #1, #3, #5, #6 and #9). GP-1.22 to
GP-1.24 are implemented on `feature/GP-1.22-1.24-phase-1-completion` (PR #11 into `develop`),
awaiting review. **The core
platform and its operator console exist**; only the internal diagnostic agent runs on them.

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Business agent specs (8) | DOCUMENTED — no business agent implemented |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-30 |
| `api` | Health; accounts; tenants and roles; agent registry and settings; workflow runs, tasks and executions; approvals; usage; monitoring |
| `agent-runtime` | Executes tasks: checkpoints, retries, recovery, policy-checked tools, budgets; routes events |
| `scheduler` | One leader: event relay, lease reaper, reconcilers, approval expiry, schedules (no API creates them), alerts, retention |
| `web` | Operator console: sign-in, workspaces, diagnostic runs and task graph, executions, approvals, dead letters, agent settings, health. **No screens** for tenant settings, usage reports or members |
| Model | Simulated by default. The Claude API provider is implemented and tested against a stub; **it has never called the real API** |
| Spending limits | Enforced per execution and run; agent-daily and tenant-monthly budgets are **unset by default** |
| Tracing | Optional (`make observability`); hand-written spans only |
| Database | Identity and execution tables with forced row-level security; **no business (CRM) tables** (Phase 2) |
| Production | Compose draft with TLS proxy, verified locally (`make prod-smoke`); **nothing deployed**; third-party images need updating first (SR-31) |
| Tests | From a fresh clone of `3cd15a1`, 2026-11-30: `make test` (999) four times, `make test-e2e` (9) four times, `make prod-smoke`, `make scan-images` passed. `make test-chaos` passed in the fresh clone twice and 12 times in a row afterwards; one run was interrupted when the machine slept and failed on its time limit |
| CI | For this branch, see the checks on PR #11. The nightly chaos workflow runs only once it is on the default branch |

## Next

Review of this branch. Before Phase 2: **OD-002** (search and discovery providers) and, for live
runs, **OD-005** (budget) ([DECISIONS.md](DECISIONS.md)).

Proposed on 2026-11-30: an autonomous growth pipeline with customer-discovery evidence, built in DI
phases ([GROWTH_PIPELINE_PLAN.md](GROWTH_PIPELINE_PLAN.md)). Nothing of it is built; decisions D1–D8
are open and DI-0 comes first.

## Known gaps to close

- Before any deployment: update the production `postgres` and `redis` images (SR-31, R-15).
- Before real model use: tenant budgets, a provider-side limit, SR-18 and SR-29.

Open security findings are listed in [SECURITY.md](SECURITY.md) §15.

## Branch state

- `develop` (`3449989`) contains Phase 0 and GP-1.01–1.21.
- `feature/GP-1.22-1.24-phase-1-completion`: pushed; PR #11 open.
