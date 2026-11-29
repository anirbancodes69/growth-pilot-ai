# GrowthPilot AI — Cost Model

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Status:** DOCUMENTED · **Authoritative for:** cost drivers, price sources, model selection policy, budgets, anomaly detection

Related: [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) §6 · [ORCHESTRATION.md](ORCHESTRATION.md) §10 · [OBSERVABILITY.md](OBSERVABILITY.md) · [DEPLOYMENT.md](DEPLOYMENT.md)

## 1. Price provenance rules

Every price used in code or docs is labelled:

- **VERIFIED (source, date)** — read from the provider's official pricing source on that date.
- **ESTIMATE** — assumption to be replaced; never used for billing tenants.

Prices live in configuration (`pricing.ts` table with `effectiveFrom`, `source`, `verifiedAt`), not
scattered in code. `usage_records.price_source` records which kind was applied. Re-verify all prices
before each release and before Phase 6 billing.

## 2. Claude API (VERIFIED — Anthropic model/pricing reference cached 2026-11-03; re-check at anthropic.com/pricing before budgeting)

| Model ID | Tier use | Input $/MTok | Output $/MTok | Notes |
|---|---|---|---|---|
| `claude-haiku-5-5` | `fast` | 0.10 | 0.50 | For prompts ≤ 100K tokens; 0.50 / 2.50 beyond |
| `claude-sonnet-5-5` | `standard` | 2.00 | 10.00 | Cache reads 0.10 |
| `claude-opus-5-5` | `deep` | 4.00 | 20.00 | Cache reads 0.20 |

Also verified from the same source: Message Batches run asynchronously at **50%** of standard cost;
prompt caching bills cache reads far below base input price (exact write/read multipliers to be
confirmed from the pricing page when implementing `pricing.ts`). Opus 5.5's default effort is
`medium`; effort is set explicitly per agent.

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

> **Not yet enforced.** Until GP-1.20 no spending limit stops an execution; only turn, tool-call and
> time limits apply. Token counts are recorded per execution.

## 6. Tracking

- **Per call:** `usage_records` row with tokens by type (input, output, cache read, cache write),
  model, price per million units, cost, price source.
- **Per execution / task / run / agent / tenant:** aggregates (materialised daily for dashboards).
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
