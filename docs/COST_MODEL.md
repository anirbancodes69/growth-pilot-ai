# GrowthPilot AI — Cost Model

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Status:** metering and budgets IMPLEMENTED (GP-1.20); anomaly detection DOCUMENTED · **Authoritative for:** cost drivers, price sources, model selection policy, budgets, anomaly detection

Related: [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) §6 · [ORCHESTRATION.md](ORCHESTRATION.md) §10 · [OBSERVABILITY.md](OBSERVABILITY.md) · [DEPLOYMENT.md](DEPLOYMENT.md)

## 1. Price provenance rules

Every price used in code or docs is labelled:

- **VERIFIED (source, date)** — read from the provider's official pricing source on that date.
- **ESTIMATE** — assumption to be replaced; never used for billing tenants.

Prices live in configuration (`pricing.ts` table with `effectiveFrom`, `source`, `verifiedAt`), not
scattered in code. `usage_records.price_source` records which kind was applied. Re-verify all prices
before each release and before Phase 6 billing.

## 2. Claude API (VERIFIED — [pricing page](https://platform.claude.com/docs/en/about-claude/pricing), read 2026-11-30)

US dollars per million tokens, global routing, standard speed.

| Model ID | Tier use | Input | Output | Cache write (5 min) | Cache read |
|---|---|---|---|---|---|
| `claude-haiku-5-5`, prompt ≤ 100K tokens | `fast` | 0.10 | 0.50 | 0.125 | 0.01 |
| `claude-haiku-5-5`, longer prompts | `fast` | 0.50 | 2.50 | 0.625 | 0.05 |
| `claude-sonnet-5-5` | `standard` | 2.00 | 10.00 | 2.50 | 0.10 |
| `claude-opus-5-5` | `deep` | 4.00 | 20.00 | 5.00 | 0.20 |

The price book (`packages/control-plane/src/pricing.ts`) also lists the other models a server-side
refusal fallback may choose. Message Batches (not used) cost 50% of standard. US-only inference (not
used) costs 1.1×.

**Refusal fallback** (enabled by default for models that support it): each attempt is billed at its
own model's rates and reported in `usage.iterations`; an attempt that declined before producing
output is billed only for the `bio`, `frontier_llm` and `reasoning_extraction` categories
([refusals and fallback](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback),
read 2026-11-30). One usage record is written per billed attempt.

## 3. Other cost drivers (ESTIMATES — not verified)

| Driver | Unit | Assumption for planning | Verify in |
|---|---|---|---|
| Business search / places API | per request | Unknown until provider chosen (OD-002); some have free tiers with restrictive terms | GP-2.02 |
| Web search API | per 1k queries | Unknown (OD-002) | GP-2.02 |
| Website analysis | PSI API quota (free tier, verify) or self-hosted compute | Compute on app host | GP-2.03 |
| PostgreSQL | RDS small instance + storage + backups, monthly | Low tens of USD/month order of magnitude — **estimate** | GP-6.04 |
| App host | 1 EC2 instance (Graviton, 2 vCPU/4–8 GB), monthly | Tens of USD/month — **estimate** | GP-6.04 |
| Redis | On app host (container) | ~0 incremental | — |
| Email sending | per 1k emails or mailbox subscription | Depends on OD-003 | GP-3.01 |
| Observability | CloudWatch logs ingestion/storage | Low; cap log retention | GP-6.04 |
| Storage | S3 for evidence screenshots/backups | Low | GP-2.03 |
| Embeddings | per MTok | Provider TBD (OD-012) | GP-5.02 |

## 4. Model selection policy

1. **Cheapest adequate tier by default.** Each agent step declares a tier; `standard` is the default
   for multi-step reasoning, `fast` for classification/extraction/summarisation, `deep` only where an
   eval shows a measurable quality gain that matters (proposals, market strategy).
2. **Measure before changing tiers.** A tier change is an agent version bump and must pass that
   agent's eval (§6 of [TESTING_STRATEGY.md](TESTING_STRATEGY.md)); compare cost **per completed task**, not per call.
3. **Free wins first:** stable cacheable prefixes (tools + system instructions first, volatile data
   last), compact tool results (send evidence excerpts, not full pages), cap turns/tool calls.
4. **Effort before model:** try lower effort on the same model before adding a cheaper-model cascade.
5. **Batch** non-urgent bulk work (nightly re-scoring, analytics) via Message Batches.
6. Per-tenant override of tiers allowed only downward in cost unless the tenant plan permits `deep`.

## 5. Budgets & limits

| Level | Control | Default (customer zero; owner to confirm — OD-005) |
|---|---|---|
| Execution | `limits.maxCostMicros`, `maxTurns`, `maxToolCalls` per agent version | e.g. Prospecting $2.00, Audit $0.50, Qualification $0.30 per execution (estimates to tune) |
| Workflow run | `workflow_runs.budget_micros` set at creation (required) | e.g. $10 per prospecting run |
| Tenant daily / monthly | `tenant_agent_configs.daily_budget_micros`, `tenants.monthly_budget_micros` | Set by owner |
| Platform | Provider-side spend limits on API keys where available | Set by owner |

Enforcement: reserve → call → commit ([ORCHESTRATION.md](ORCHESTRATION.md) §10). At 80% of any
budget: notify. At 100%: stop new work at that level (`BUDGET_EXHAUSTED`), never mid-side-effect.

**As built (GP-1.20).** Every model call goes through the meter (`Meter`, control plane):

1. **Reserve** the worst case — estimated input tokens (characters ÷ 3, plus the tool-use
   instructions) at the cache-write rate and the agent's full output limit — against the execution
   limit, the run budget, the agent's daily budget and the tenant's monthly budget (UTC periods; the
   last two only when set). Reservations of calls in progress count, one tenant at a time, so
   concurrent calls cannot together overshoot.
2. **Refuse** if it does not fit: no call is made and the task is `CANCELLED`
   (`BudgetExhaustedError`). Raising the budget does not revive it; start a new task or run.
3. **Commit** the reported usage: `usage_records`, `agent_executions.cost_micros`,
   `workflow_runs.spent_micros`, and the reservation is removed, in one transaction. Each crossing of
   80% or 100% publishes `BUDGET_THRESHOLD_REACHED` once.

Limits of this design:

- The input estimate is not a token count, and a fallback model may cost more than the model
  reserved for, so a budget can be exceeded by the difference on the last call.
- A call that fails or is cancelled part-way records nothing, although the provider may bill the
  tokens it processed. Set a provider-side limit as well.
- A model without a price is never called; an unlisted fallback model is charged at the highest
  listed rates and marked `ESTIMATED`.
- Paid tools do not exist yet, so only model calls are metered. Nobody is notified beyond the event
  and a log line.

## 6. Tracking

- **Per call:** `usage_records`, one row per token kind (input, output, cache read, cache write), with
  model, price per million units, cost and price source.
- **Aggregates:** `GET /usage?from&to&groupBy=agent|model|day|workflow_run` (owners and
  administrators), computed on request; execution cost appears on `GET /tasks/{id}`.
- **Unit economics:** cost per qualified lead, per sent message, per proposal, per won deal (Growth Analyst, Phase 4).

## 7. Cost anomaly detection

Hourly job compares spend per tenant×agent to a trailing 7-day baseline: > 3× baseline or a single
execution > 2× its version's p95 cost → alert and auto-pause that agent for the tenant pending review
([runbooks/cost-spike.md](runbooks/cost-spike.md)).

## 8. Illustrative per-lead LLM cost (ESTIMATE — token counts are assumptions)

| Step | Model | Assumed tokens (in / out) | Arithmetic at §2 prices |
|---|---|---|---|
| Prospecting share per lead (run of 20) | Sonnet 5.5 | 7.5K / 0.75K | ≈ $0.015 + $0.0075 ≈ $0.02 |
| Page summaries (4 pages) | Haiku 5.5 | 32K / 2K | ≈ $0.0032 + $0.001 ≈ $0.004 |
| Audit synthesis | Sonnet 5.5 | 20K / 3K | ≈ $0.04 + $0.03 = $0.07 |
| Qualification | Sonnet 5.5 | 15K / 2K | ≈ $0.03 + $0.02 = $0.05 |
| **Total per lead** | | | **≈ $0.15** before caching savings, excluding search/provider costs |

These are planning numbers only; Phase 2 replaces them with measured `usage_records` data (task GP-2.12).
