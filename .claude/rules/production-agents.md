---
paths:
  - "packages/agents/**"
  - "packages/agent-sdk/**"
  - "services/agent-runtime/**"
---

# Production agent rules

Authoritative: `docs/AGENT_ARCHITECTURE.md`, `docs/AGENT_LIFECYCLE.md`, `docs/ORCHESTRATION.md`, `docs/agents/<AGENT>.md`.

These files implement **GrowthPilot production agents** — application code. They are unrelated to
Claude Code subagents in `.claude/agents/`; never copy prompts or config between them.

- Declare agents only via `defineAgent()`. Any change to instructions, schemas, tools, model tier or limits requires a **version bump**; versions are immutable.
- Input and output are Zod schemas; final output is validated before any write. Claims (findings, score components, personalisation) must reference evidence IDs.
- Agents never perform I/O directly: all side effects are tools executed by the Tool Gateway after policy evaluation. No raw `fetch`, DB client or queue access from agent code.
- External content enters prompts only through the untrusted-content wrapper. Tenant, recipients and permissions come from the task record, never from model output.
- Claude API usage: official `@anthropic-ai/sdk`; `tool_choice: auto` (forced tool choice is rejected by current 5.5 models); structured outputs for final answers; explicit `effort`; handle `stop_reason: "refusal"`; keep the cacheable prefix (tools + system) stable; model IDs from config tiers only.
- Persist a checkpoint (execution step) before starting the next step; side-effecting tool calls carry idempotency keys.
- Respect `AbortSignal` cancellation, timeouts, budgets (reserve → commit) and loop limits.
- Each agent change updates its eval dataset/baseline and `docs/agents/<AGENT>.md`.
