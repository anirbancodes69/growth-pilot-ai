# ADR-0009: Self-hosted agent loop on the Claude Messages API behind an LlmProvider interface

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
Production agents must run independently of Claude Code, persist state, obey our policy engine and
budgets, and checkpoint every step. Claude API is the initial intelligence provider. Options for
running agents with Claude: (1) own loop on the Messages API with client-defined tools, (2) the SDK
Tool Runner helper, (3) Anthropic Managed Agents (hosted loop + sandbox, beta), (4) Claude Agent SDK
(Claude Code harness as a library, oriented to coding/filesystem agents).

## Decision
GrowthPilot implements its **own agent loop** in `packages/agent-sdk` on the Messages API via the
official Anthropic TypeScript SDK (`@anthropic-ai/sdk`), behind an `LlmProvider` interface with a
`FakeLlmProvider` for tests. Key API practices (verified against Anthropic reference, 2026-11):
- `tool_choice: auto` only; current Opus/Sonnet 5.5 models reject forced `any`/`tool` → final answers via structured outputs (`output_config.format`), re-validated with Zod.
- Explicit `effort` per agent (Opus 5.5 defaults to `medium`); adaptive thinking (cannot be disabled on Opus 5.5).
- Handle `stop_reason: "refusal"` explicitly; streaming for long outputs; prompt caching on the stable prefix.
- Parallel tool results returned together in one message; tool inputs schema-validated before execution.
- Model IDs are configuration (`LLM_MODEL_FAST|STANDARD|DEEP`).

## Alternatives considered
| Option | Why not |
|---|---|
| Managed Agents | Loop and session state hosted by Anthropic; our policy engine, per-step checkpoints in our DB, tenant data residency and per-tenant budget enforcement would sit outside our control plane; beta; extra runtime billing |
| Tool Runner helper | Viable for simple cases; per-turn hooks exist, but we need to persist every step and suspend for approvals mid-loop — owning the loop is clearer |
| Claude Agent SDK | Built for coding/filesystem agents with built-in tools we must not expose |

## Consequences
+ Full control over persistence, policy, budgets, provider replacement.
− We maintain the loop (context management, retries, compaction strategy) — kept small and well-tested.

## Revisit when
Managed Agents (or another hosted runtime) can enforce external policy hooks with our persistence and data-handling requirements, or loop maintenance cost grows.
