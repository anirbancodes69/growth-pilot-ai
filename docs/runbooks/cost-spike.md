# Runbook: Cost spike or budget exhausted

**Applies from:** Phase 1 (GP-1.20+) · **Last reviewed:** 2026-11-28 · Background: [../COST_MODEL.md](../COST_MODEL.md)

## Signals
Cost anomaly alert (> 3× baseline), 80%/100% budget notifications, auto-paused agent, provider billing alert.

## Steps
1. **Contain:** confirm the auto-pause took effect; if not, pause the agent(s) and cancel the offending workflow run(s). For a suspected leaked key, go to [security-incident.md](security-incident.md) immediately and rotate.
2. **Locate:** `GET /usage?groupBy=agent` and by workflow run; find executions with highest `cost_micros`; inspect their steps (turn count, tool loops, context size, cache hit tokens).
3. **Classify cause:**
   - Loop (repeated tool calls) → check loop guards/limits; lower `maxTurns`/`maxToolCalls`.
   - Context bloat (large tool results) → trim tool outputs, store as evidence and pass excerpts.
   - Cache misses (`cache_read_tokens` ≈ 0) → find volatile content in the prompt prefix.
   - Wrong tier (deep where standard suffices) → config/version change with eval.
   - Legitimate volume → raise budget deliberately (owner decision) or schedule batch processing.
4. **Fix** via a versioned agent change or config change; **resume** the agent; monitor one cycle.
5. **Record** in PROJECT_STATUS; adjust anomaly thresholds if noisy.
