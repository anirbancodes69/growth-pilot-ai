# GrowthPilot AI — Observability & Operations

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-30 · **Status:** logs, health, manual tracing, tenant monitoring and automatic pause IMPLEMENTED (GP-1.21); the rest DOCUMENTED · **Authoritative for:** logs, traces, metrics, health checks, alerting

Related: [ARCHITECTURE.md](ARCHITECTURE.md) · [AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md) · [COST_MODEL.md](COST_MODEL.md) · [runbooks/](runbooks/) · [ADR-0014](decisions/0014-observability-stack.md)

## 1. Approach: start simple, stay standard

- **Phase 1:** the system of record for agent observability is **PostgreSQL** (executions, steps,
  tool calls, policy decisions, usage). The operator dashboard reads it directly. Plus structured
  JSON logs and OpenTelemetry instrumentation in every service.
- **Locally, optional:** `docker compose --profile observability up` adds an OpenTelemetry Collector
  and Jaeger for trace exploration (GP-1.21).
- **Production (first release):** logs → CloudWatch; traces exported via OTLP to a backend chosen
  at deploy (OD-014: AWS X-Ray via ADOT collector vs a hosted OTLP backend); metrics derived from
  PostgreSQL plus CloudWatch host/container metrics.
- **Prometheus + Grafana** are introduced only when PostgreSQL-derived dashboards stop being enough
  (Phase 5–6), via the Collector — instrumentation does not change.

## 2. Structured logging

pino JSON to stdout. Mandatory fields: `timestamp`, `level`, `service`, `env`, `version`, `msg`,
`traceId`, `spanId`, and when applicable `tenantId`, `userId`, `workflowRunId`, `taskId`,
`executionId`, `agentKey`, `agentVersion`, `correlationId`. Redaction of secrets/PII paths
configured centrally. No prompt bodies or external content in logs (they live in `execution_steps`
with access control).

## 3. Tracing

OpenTelemetry Node SDK with HTTP, NestJS, pg, ioredis auto-instrumentation plus manual spans:

```
HTTP POST /workflow-runs ─┐
                          └─ outbox publish ─▶ job agent.prospecting
                                                └─ execution (attrs: tenant, agent, version, attempt)
                                                    ├─ llm.call (model, tokens in/out/cache, cost, latency, stop_reason)
                                                    ├─ tool.invoke (tool, action_class, policy decision, latency)
                                                    └─ commit
```

Trace context propagates through job data (`traceparent`) and event envelopes so a whole workflow
run is one connected trace tree (linked spans across async hops). `trace_id` is stored on
`agent_executions` for UI → trace navigation.

**As built (GP-1.21).** Tracing is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set;
`make observability` starts the collector and Jaeger and sets it. Spans are written in application
code only — there is **no auto-instrumentation** yet, so database and Redis calls and the web app do
not appear (Node's module hooks for ESM instrumentation are still to be evaluated).

| Span | Where | Main attributes |
|---|---|---|
| `HTTP <method> <route>` | `api` (health routes excluded) | method, route pattern, status |
| `agent.execution` | `agent-runtime` | tenant, task, execution, agent, version, attempt, outcome |
| `llm.call` | meter | model, tokens, cost, stop reason |
| `tool.invoke` | Tool Gateway | tool, action class, outcome |
| `execution.commit` | control plane | how the execution ended |
| `outbox.publish` | `scheduler` | event ID |
| `event.route` | `agent-runtime` | tenant, event ID and type |

The trace context is stored on tasks and events (`trace_context`), not in job payloads, so a run, its
tool calls and every follow-up form one trace; `agent_executions.trace_id` records it. Spans never
carry inputs, outputs, tool arguments, prompts, paths or error messages. Log records include
`traceId` and `spanId` while a span is active, and the API's `X-Request-Id` is the trace ID.

## 4. Metrics (definitions)

| Metric | Source | Dimensions |
|---|---|---|
| Task throughput, success/failure/dead-letter rate | `tasks`, `agent_executions` | agent, tenant, status |
| Execution duration (p50/p95) | `agent_executions` | agent, version |
| Retry count per task | `tasks.attempt_count` | agent |
| Queue depth & oldest job age | BullMQ (sampled by scheduler into a metrics table / OTel) | queue |
| API latency & error rate | OTel HTTP spans | route, status |
| Claude API latency, error/429 rate | `execution_steps`, spans | model |
| Tokens (in/out/cache read/cache write) | `usage_records` | agent, model, tenant |
| Model and tool cost | `usage_records` | agent, tenant, workflow run |
| Approval wait time | `approvals.resolved_at − requested_at` | action class |
| Workflow completion time | `workflow_runs` | kind |
| Policy denials | `policy_decisions` | reason code, agent |
| Agent heartbeat freshness | worker heartbeats | replica, queue |

## 5. Health, alerts and automatic protection

| Check | Endpoint / mechanism |
|---|---|
| Liveness | `GET /health/live` (api), worker heartbeat file/endpoint (`agent-runtime`, `scheduler`) — Docker `HEALTHCHECK` |
| Readiness | `GET /health/ready`: PostgreSQL + Redis reachable, migrations at expected version |
| Infra | `pg_isready`, `redis-cli ping`, `mailpit readyz` (IMPLEMENTED in Compose) |

| Alert (Phase 1: dashboard + email to operator; later paging) | Default threshold |
|---|---|
| Agent failure rate | > 20% over 30 min (≥ 5 executions) → **auto-pause agent for tenant** |
| Dead letters | ≥ 3 in 1 h for an agent |
| Queue age | oldest job > 15 min |
| Cost anomaly | hourly spend > 3× trailing 7-day hourly average, or > 80% of daily budget → notify; 100% → stop ([COST_MODEL.md](COST_MODEL.md)) |
| Lease reaper activity | > 5 abandoned executions in 15 min (crash loop) |
| Outbox lag | unpublished events older than 2 min |
| Approval backlog | pending approvals older than 24 h |

**As built (GP-1.21).** `GET /monitoring/agents?windowMinutes=` returns, per agent, task counts,
execution outcomes, failure rate, p50/p95 duration, retries, tokens, cost, policy denials, pending
approvals and mean approval wait, plus workflow completion times and the alerts above (computed on
request; nothing is emailed). `GET /monitoring/queues` returns the tenant's waiting work from
PostgreSQL; Redis queue depth spans tenants and is not exposed. Not served: API latency and error
rate, Claude API latency and 429 rate (visible in traces only), worker heartbeat freshness, and the
cost-anomaly rule.

The scheduler checks failure rates every minute and **pauses** the agent for that tenant (a paused
agent's tasks wait). Failed, timed-out and interrupted executions count as failures; work handed back
on shutdown does not. Only a person resumes it (`PATCH /agents/{key}/config` with `paused: false`),
and earlier failures then stop counting. It also logs a warning when events wait to be published.

## 6. Runbooks

| Situation | Runbook |
|---|---|
| Local environment won't start | [runbooks/local-environment-troubleshooting.md](runbooks/local-environment-troubleshooting.md) |
| Stuck, failing or dead-lettered tasks | [runbooks/stuck-or-dead-lettered-tasks.md](runbooks/stuck-or-dead-lettered-tasks.md) |
| Cost spike / budget exhausted | [runbooks/cost-spike.md](runbooks/cost-spike.md) |
| Claude API / provider outage | [runbooks/llm-provider-outage.md](runbooks/llm-provider-outage.md) |
| Suspected security incident / secret leak | [runbooks/security-incident.md](runbooks/security-incident.md) |
| Backup & restore | [runbooks/backup-and-restore.md](runbooks/backup-and-restore.md) |
