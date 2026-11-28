# ADR-0014: Observability — OpenTelemetry + pino; PostgreSQL-backed agent monitoring first

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Every execution must be observable (principle 9), but initial observability must not be overcomplicated.

## Decision
- Instrument all services with the OpenTelemetry Node SDK and pino JSON logs from Phase 1.
- Agent execution observability (steps, tool calls, policy decisions, cost) is stored in PostgreSQL
  and shown in the operator UI — this is the primary monitoring surface for the MVP.
- Local optional `observability` Compose profile: OTel Collector + Jaeger.
- Production trace backend chosen at deploy time (OD-014). Prometheus/Grafana introduced only when
  needed, via the Collector, without re-instrumentation.

## Alternatives considered
- Full Prometheus + Grafana + Loki + Tempo from day one: four more services to run and secure for one operator.
- Vendor APM agents: lock-in; OTel keeps options open.

## Consequences
+ Low initial complexity, standard instrumentation, business-level visibility in-app.
− Some infra metrics (queue depth) need explicit sampling code.
