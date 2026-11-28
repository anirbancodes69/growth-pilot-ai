# Runbook: Claude API or external provider outage / degradation

**Applies from:** Phase 1 · **Last reviewed:** 2026-11-28

## Signals
Rising 429/5xx/overloaded errors in execution steps, retry storms, circuit breaker open, queue age alerts.

## Behaviour by design
- SDK-level retries inside a step, then task-level retries with exponential backoff (`RETRY_SCHEDULED`).
- Circuit breaker per provider stops new calls for a cool-down; tasks are delayed, not failed.
- Nothing is lost: state is in PostgreSQL; tasks resume from checkpoints.

## Steps
1. Check the provider's status page; confirm from `execution_steps` error codes.
2. If prolonged: pause non-urgent agents (Market Intelligence, Growth Analyst) to preserve rate limits for the core pipeline.
3. Rate limiting (429) rather than outage: lower agent concurrency (`concurrency.global`) or spread schedules; consider Batch API for bulk work.
4. Model-specific problem (e.g. refusals spike or a model deprecation): switch the tier's model ID in configuration only after the agent eval passes on the alternative model.
5. After recovery: watch for a thundering herd of retries; temporarily cap concurrency; review dead letters per [stuck-or-dead-lettered-tasks.md](stuck-or-dead-lettered-tasks.md).
