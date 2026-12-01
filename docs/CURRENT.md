# GrowthPilot AI — Current Development State

**Last updated:** 2026-12-01 · **Current phase:** Phase 2 (Growth Pipeline, MVP) — in progress; GP-2.15 to GP-2.21 completed, GP-2.22 next ([order of work](TASKS.md#order-of-work))

## Where we are

Phase 1 is complete. On 2026-11-30 the owner accepted the growth pipeline decisions D1–D8: the MVP is
now that pipeline, evidence first ([ADR-0021](decisions/0021-evidence-first-growth-pipeline.md)).
GP-2.15–2.21 are merged into `develop` (PRs #14, #17 and #18). **Prospects and conversations can be
imported, opt-outs are recorded, an agent extracts quotes from replies — so far only with a scripted
model — and a person reviews them in the console. Nothing can send a message.**

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Business agent specs (8) | `engagement`: evidence extraction IMPLEMENTED (fake model only); the rest DOCUMENTED |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-30 |
| `api` | Health; accounts; tenants and roles; agent registry and settings; workflow runs, tasks and executions; approvals; usage; monitoring; **campaigns, prospects, conversations, messages and suppressions** |
| `agent-runtime` | Executes tasks: checkpoints, retries, recovery, policy-checked tools, budgets; routes events. Runs `engagement` for each imported reply **only when a model is configured**; otherwise those tasks wait, queued |
| `scheduler` | One leader: event relay, lease reaper, reconcilers, approval expiry, schedules (no API creates them), alerts, retention |
| `web` | Operator console, including **conversations and evidence review**. No screens to import or create campaigns, nor for tenant settings, usage reports or members |
| Opt-out | Rules recognise English requests when a message is stored and suppress the sender. **The policy engine does not read the suppression list yet**: it still refuses every recipient |
| Model | Simulated by default. The Claude API provider is implemented and tested against a stub; **it has never called the real API** |
| Spending limits | Enforced per execution and run; agent-daily and tenant-monthly budgets are **unset by default** |
| Tracing | Optional (`make observability`); hand-written spans only |
| Database | Identity, execution and pipeline tables with forced row-level security. Pipeline records **cannot be deleted** (synthetic data only) |
| Production | Compose draft with TLS proxy, verified locally (`make prod-smoke`); **nothing deployed**; third-party images need updating first (SR-31) |
| Tests | GP-2.21 tree, local, 2026-12-01: `make test` (1280), `make lint`, `make typecheck`, `make contracts-check` against GP-2.20, `make config`, `make compose-lint` and `make test-e2e` (10) passed; `make up` upgraded the development database to migration `0022`. Not run for this tree: `make prod-smoke`, `make test-chaos`, a fresh clone, `make scan-images`, `make secrets-scan` |
| CI | Passed on PRs #14, #17 and #18. On `develop` after PR #18 it was still running when this was written |

## Next

**GP-2.22** (step 8): extraction and injection datasets and the DI-1 scenarios. It closes DI-1.

Open decisions that matter later: **OD-013** (retention, before any real data), **OD-005** (budget,
before real model calls), **OD-003**, **OD-007** and **OD-011** (before real mail), **OD-002** and
**OD-009** (before automated discovery) ([DECISIONS.md](DECISIONS.md)).

## Known gaps to close

- Before any real person's data: retention and erasure (SR-37, OD-013); read-only role access (SR-39).
- Before real sending: opt-out coverage (SR-38), the send-time suppression check (audit C8), legal review.
- Before any deployment: update the production `postgres` and `redis` images (SR-31, R-15).
- Before real model use: tenant budgets, a provider-side limit, SR-18, SR-29 and SR-43 (waiting replies are all processed at once).

Open security findings are listed in [SECURITY.md](SECURITY.md) §15.

## Branch state

- `develop` (`cd65cfe`) contains Phase 0, Phase 1 and GP-2.15–2.21.
- `main` contains GP-2.15–2.19; PR #19 (`develop` into `main`) is open.
