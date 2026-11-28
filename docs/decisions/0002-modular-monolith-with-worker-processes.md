# ADR-0002: Modular monolith codebase with separate worker processes

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
GrowthPilot needs independent, scalable agents, a control plane, an API and a UI. It is operated by
one person. Principle 14: prefer modular architecture over premature microservices.

## Decision
One TypeScript monorepo with strict module boundaries (packages), deployed as four processes:
`web`, `api`, `agent-runtime` (horizontally scalable, per-agent queues selectable via
`AGENT_QUEUES`), `scheduler` (single active). Phase 2 adds `web-inspector` for security isolation
(ADR-0015). Control-plane logic (registry, tasks, policy, budgets, approvals, outbox) is shared code
used by the processes, backed by one PostgreSQL database.

## Alternatives considered
| Option | Why not now |
|---|---|
| Microservice per agent | 8+ deployables, distributed transactions, high ops cost; no scale need |
| Single process doing everything | Long-running agent work would compete with API latency; no independent scaling or crash isolation |
| Container per logical agent from day one | Same ops cost as microservices; the queue-per-agent design gives the option later |

## Consequences
+ Simple deployment, local transactions (outbox pattern possible), one language/toolchain.
+ Any agent can move to a dedicated worker pool by configuration.
− Discipline required to keep module boundaries (lint rules on imports; reviewed in code review).

## Revisit when
A module needs a different scaling/availability profile that worker pools cannot provide, or team size makes independent deployment valuable.
