# ADR-0021: The MVP is the growth pipeline, built evidence first

- **Status:** Accepted
- **Date:** 2026-11-30
- **Changes:** the MVP definition ([PRD.md](../PRD.md) §5) and the phase order ([DEVELOPMENT_ROADMAP.md](../DEVELOPMENT_ROADMAP.md))

## Context
The MVP was three agents that discover, audit and qualify leads; sending and reading messages came
afterwards. The owner then asked for an autonomous growth pipeline with customer-discovery evidence.
The [audit](../audits/2026-11-30-growth-pipeline-audit.md) found that no stage of it exists, that
discovery is blocked on provider choices (OD-002, OD-009), and that evidence from conversations can be
built without any external provider. On 2026-11-30 the owner accepted the audit's recommendations
(decisions D1–D8, [GROWTH_PIPELINE_PLAN.md](../GROWTH_PIPELINE_PLAN.md) §7).

## Decision
- The MVP is the growth pipeline: phases DI-1 to DI-6 of the plan, without automated discovery.
- Evidence comes first, on prospects and conversations that a person imports.
- Automated discovery (DI-D: providers, web-inspector, prospecting, website audit and qualification
  agents) follows DI-4. It is not a condition of the MVP.
- The documented agents are extended; none is added.
- The first channel is manual import, then fake and Mailpit mail adapters. A real provider, real mail
  and live model calls are separate steps that need the owner's explicit approval.
- Autopilot is off. Every external message needs approval.
- Only synthetic conversations are used until retention and deletion are decided (OD-013). Importing
  is switched off in production unless it is deliberately enabled.

## Alternatives considered
| Option | Why not |
|---|---|
| Automated discovery first, as planned | Blocked on providers, and does not test the core idea: learning from real conversations |
| Keep both as MVP conditions | A longer path to the first usable result |
| A separate product or service for the pipeline | Duplicates tasks, policy, approvals, budgets and tenancy that already exist |

## Consequences
+ The core idea can be tested without any external provider or spending.
− Finding prospects stays manual until DI-D.
− Website audits, previously the first business value, arrive after the MVP.
