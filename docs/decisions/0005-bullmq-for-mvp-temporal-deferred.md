# ADR-0005: BullMQ on Redis for dispatch; PostgreSQL-durable task state; Temporal deferred

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Agents need scheduling, retries, recovery after crashes, long waits for approvals, and event-driven
task creation. Temporal offers durable workflows; BullMQ offers Redis-backed queues.

## Decision
Use **BullMQ** as a dispatch transport with **PostgreSQL as the source of truth** for task state
(state machine with CAS transitions, leases, checkpoints). Redis loss is recoverable via the
scheduler's reconciler. Details: [../ORCHESTRATION.md](../ORCHESTRATION.md) §3.

## Alternatives considered
| Option | Assessment |
|---|---|
| Temporal | Excellent durability/replay, but requires running Temporal server + persistence (or paid cloud), a new programming model (deterministic workflow code), and more ops — not justified by current workflows, which are short tasks + human waits |
| PostgreSQL-only queue (e.g. pg-boss / SKIP LOCKED) | Viable and fewer moving parts; BullMQ chosen for mature delayed jobs, rate limiting, concurrency controls and tooling. Revisit if Redis becomes an operational burden |
| SQS | Ties dev environment to AWS emulation; weaker local story |

## Consequences
+ Simple stack; durability does not depend on Redis persistence.
− We own the state machine, reaper and reconciler code (must be well-tested).
− Redis must run with `maxmemory-policy noeviction` (configured).

## Revisit when
Workflows need compensation/sagas across external systems, many bespoke durable timers, versioned
workflow replay, or orchestration bugs become a recurring incident source.
