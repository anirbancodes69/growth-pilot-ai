# ADR-0006: Transactional outbox, at-least-once events, idempotent consumers

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Agents publish events that create downstream work. Publishing to Redis after a DB commit can lose
events (crash between) or publish events for rolled-back work (publish before commit).

## Decision
Events are inserted into the `events` table **in the same transaction** as the domain change. The
scheduler's relay publishes unpublished rows to BullMQ and marks them published. Consumers dedupe on
`(event_id, consumer)` via `event_consumptions`; task creation also dedupes on `dedupe_key`. The
`events` table doubles as the domain event log. Delivery is at-least-once; no ordering guarantee.

## Alternatives considered
- Publish directly to Redis/BullMQ: dual-write inconsistency.
- CDC (Debezium/logical replication): robust but heavy infrastructure for this scale.

## Consequences
+ No lost or phantom events; full event history for audit and analytics.
− Relay latency (poll interval, ~0.5–1 s) acceptable for business workflows.
− Consumers must be written idempotently (enforced in review and tests).
