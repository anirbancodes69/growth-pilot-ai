# GrowthPilot AI — Current Development State

**Last updated:** 2026-12-01 · **Current phase:** Phase 2 (Growth Pipeline, MVP) — in progress; GP-2.15 to GP-2.21 completed, GP-2.22 in review ([order of work](TASKS.md#order-of-work))

## Where we are

Phase 1 is complete. On 2026-11-30 the owner accepted the growth pipeline decisions D1–D8: the MVP is
now that pipeline, evidence first ([ADR-0021](decisions/0021-evidence-first-growth-pipeline.md)).
GP-2.15–2.21 are merged into `develop`. GP-2.22, on `feature/GP-2.22-evaluation` (PR #21 into `develop`),
completes the first evidence phase (DI-1). **Prospects and conversations can be imported, opt-outs are recorded, an agent
extracts quotes from replies, and a person reviews them in the console. Every model in every test is
scripted: how well a real model reads replies is unknown. Nothing can send a message.**

## What exists

| Area | State |
|---|---|
| Product & architecture docs | DOCUMENTED (see [README.md](README.md) index) |
| Business agent specs (8) | `engagement`: evidence extraction IMPLEMENTED and evaluated with scripted models only; the rest DOCUMENTED |
| Docker dev stack: postgres, redis, mailpit, deps, migrate, web, api, agent-runtime, scheduler | IMPLEMENTED + VERIFIED 2026-11-30 |
| `api` | Health; accounts; tenants and roles; agent registry and settings; workflow runs, tasks and executions; approvals; usage; monitoring; **campaigns, prospects, conversations, messages and suppressions** |
| `agent-runtime` | Executes tasks: checkpoints, retries, recovery, policy-checked tools, budgets; routes events. Runs `engagement` for each imported reply **only when a model is configured**; otherwise those tasks wait, queued |
| `scheduler` | One leader: event relay, lease reaper, reconcilers, approval expiry, schedules (no API creates them), alerts, retention |
| `web` | Operator console, including **conversations and evidence review**. No screens to import or create campaigns, nor for tenant settings, usage reports or members |
| Opt-out | Rules recognise direct English requests when a message is stored (14 of 26 labelled refusals) and suppress the sender; a model reading the reply is a second check. **The policy engine does not read the suppression list yet**: it still refuses every recipient |
| Model | Simulated by default. The Claude API provider is implemented and tested against a stub; **it has never called the real API** |
| Spending limits | Enforced per execution and run; agent-daily and tenant-monthly budgets are **unset by default** |
| Tracing | Optional (`make observability`); hand-written spans only |
| Database | Identity, execution and pipeline tables with forced row-level security. Pipeline records **cannot be deleted** (synthetic data only) |
| Production | Compose draft with TLS proxy, verified locally (`make prod-smoke`); **nothing deployed**; third-party images need updating first (SR-31) |
| Tests | GP-2.22 tree, local, 2026-12-01: `make lint`, `make typecheck`, `make test` (1363), `make contracts-check`, `make config`, `make compose-lint`, `make images`, `make test-e2e` (10), `make prod-smoke` and `make test-chaos` passed; `make up` succeeded. On the committed history `make secrets-scan` passed. Not run for this tree: a fresh clone, `make scan-images` |
| CI | Passed on `develop` after PR #20. For GP-2.22, see the checks on PR #21 |

## Next

1. Review of GP-2.22.
2. **Step 9 (DI-2):** campaigns, hypotheses and discovery questions. Its task IDs are to be created.
3. When the owner wants real model results: close SR-18 and SR-29, set a budget (OD-005), then a small
   approved trial against the evaluation dataset (decision D6).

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

- `develop` (`e959fea`) contains Phase 0, Phase 1 and GP-2.15–2.21.
- `main` contains GP-2.15–2.19; PR #19 (`develop` into `main`) was open when this was written.
- `feature/GP-2.22-evaluation`: pushed; PR #21 open into `develop`.
