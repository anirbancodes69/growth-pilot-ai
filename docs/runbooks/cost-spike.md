# Runbook: Cost spike or budget exhausted

**Applies from:** Phase 1 (GP-1.20+) · **Last reviewed:** 2026-11-30 · Background: [../COST_MODEL.md](../COST_MODEL.md)

## Signals
`BUDGET_THRESHOLD_REACHED` events and `budget threshold reached` log lines (80%, 100%), tasks
cancelled with `BudgetExhaustedError`, provider billing alert. Automatic cost-anomaly detection is not
built yet.

## Steps
1. **Contain:** disable the agent(s) (`PATCH /agents/{key}/config` with `enabled: false`) and cancel
   the offending workflow run(s); lower the monthly budget if needed. For a suspected leaked key, go to
   [security-incident.md](security-incident.md) immediately and rotate.
2. **Locate:** `GET /usage?groupBy=agent` and `groupBy=workflow_run`; find executions with the highest
   `cost_micros`; inspect their steps (turn count, tool loops, context size, cache read tokens).
3. **Classify cause:**
   - Loop (repeated tool calls) → check loop guards/limits; lower `maxTurns`/`maxToolCalls`.
   - Context bloat (large tool results) → trim tool outputs, store as evidence and pass excerpts.
   - Cache misses (`cache_read_tokens` ≈ 0) → find volatile content in the prompt prefix.
   - Wrong tier (deep where standard suffices) → config/version change with eval.
   - Legitimate volume → raise budget deliberately (owner decision) or schedule batch processing.
4. **Fix** via a versioned agent change or config change; **resume** the agent; monitor one cycle.
5. **Record** in PROJECT_STATUS; adjust anomaly thresholds if noisy.
