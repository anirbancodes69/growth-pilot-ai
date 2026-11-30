# GrowthPilot AI — Production Agent Architecture

**Doc version:** 0.3.0 · **Last reviewed:** 2026-12-01 · **Status:** SDK IMPLEMENTED (`packages/agent-sdk`, GP-1.12); `engagement` evidence extraction IMPLEMENTED with a fake model (GP-2.20); other business agents DOCUMENTED · **Authoritative for:** what a production agent is, its definition, tools, execution loop, model use

Related: [AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md) · [ORCHESTRATION.md](ORCHESTRATION.md) · [AGENT_MEMORY.md](AGENT_MEMORY.md) · [AUTONOMY_POLICY.md](AUTONOMY_POLICY.md) · [agents/](agents/) · [ADR-0009](decisions/0009-self-hosted-agent-loop-on-claude-api.md)

> **Production agents vs development subagents.** A *GrowthPilot production agent* is application
> code in `packages/agents/`, executed by the `agent-runtime` service for tenants. A *Claude Code
> development subagent* lives in `.claude/agents/` and only helps engineers write the code. They share
> no code, no prompts and no runtime. Never describe one as the other.

## 1. The eight production agents

| Agent key | Name | Primary output | Phase | Spec |
|---|---|---|---|---|
| `market_intelligence` | Market Intelligence | Market opportunity reports, segment recommendations | 5 | [agents/MARKET_INTELLIGENCE.md](agents/MARKET_INTELLIGENCE.md) |
| `prospecting` | Prospecting | Companies, contacts, leads (stage PROSPECT) | 2, after the MVP | [agents/PROSPECTING.md](agents/PROSPECTING.md) |
| `website_audit` | Website Audit | Website audits with evidenced findings | 2, after the MVP | [agents/WEBSITE_AUDIT.md](agents/WEBSITE_AUDIT.md) |
| `lead_qualification` | Lead Qualification | Lead scores & qualification decisions | 2, after the MVP | [agents/LEAD_QUALIFICATION.md](agents/LEAD_QUALIFICATION.md) |
| `outreach` | Outreach | Campaign plans, message drafts, sends (under policy) | 2 (MVP) | [agents/OUTREACH.md](agents/OUTREACH.md) |
| `engagement` | Engagement | Reply classifications, suggested responses, escalations | 2 (MVP) | [agents/ENGAGEMENT.md](agents/ENGAGEMENT.md) |
| `proposal` | Proposal | Proposals, statements of work | 4 | [agents/PROPOSAL.md](agents/PROPOSAL.md) |
| `growth_analyst` | Growth Analyst | Analytics reports, strategy recommendations | 2 (MVP), 4 | [agents/GROWTH_ANALYST.md](agents/GROWTH_ANALYST.md) |

A ninth, internal agent `system_diagnostic` (IMPLEMENTED, `packages/agents`) exercises the runtime
end-to-end with no external calls; it is a test fixture, not a business agent. Its tools echo text,
fail a set number of times (`diagnostic.flaky`), request an action that needs approval and ask for a
further task. Only system agents may
define a **simulation** (scripted model behaviour used when no model is configured), so business
results can never be fabricated.

The registry (IMPLEMENTED, `packages/control-plane`) is synchronised by `api` and `agent-runtime` at
start-up. Versions are immutable: a changed definition under an existing version stops the process.
During development, bump the version whenever behaviour changes.

## 2. Agent definition (code contract)

Each agent is declared once in code with `defineAgent()` from `packages/agent-sdk`. The registry
syncs definitions to the database at start-up. Shape (see `packages/agent-sdk/src/agent.ts`; the
example shows a Phase 2 agent that does not exist yet):

```ts
export const prospectingAgent = defineAgent({
  key: 'prospecting',                    // unique, stable identity
  type: 'business',                      // 'business' | 'system'
  version: '1.0.0',                      // semver; bump on any behavioural change
  description: 'Discovers potential customers from permitted sources.',
  objectives: ['Find businesses matching criteria', 'Record evidence for each fact'],
  instructions: loadPrompt('prospecting/v1.md'), // versioned system instructions (file, hashed)
  capabilities: ['business_discovery', 'company_research'],
  input: ProspectingInputSchema,         // Zod
  output: ProspectingOutputSchema,       // Zod; validated before anything is persisted
  tools: ['search.businesses', 'directory.lookup', 'web.fetch_page', 'crm.upsert_company', 'evidence.record'],
  memory: { read: ['task', 'tenant_knowledge', 'agent_persistent'], write: ['task', 'agent_persistent'] },
  emits: ['PROSPECT_DISCOVERED'],
  mayRequest: ['website_audit'],         // allowed downstream agents (policy-checked)
  model: { tier: 'standard', effort: 'medium', maxTokensPerTurn: 16_000 },
  limits: { maxTurns: 30, maxToolCalls: 60, timeoutMs: 15 * 60_000, maxCostMicros: 2_000_000 },
  retry: { maxAttempts: 3, backoff: 'exponential', baseDelayMs: 30_000 },
  concurrency: { perTenant: 2, global: 8 },
});
```

An agent with a `mayRequest` list also lists the `tasks.request` tool. `publishes(input, output)`
returns the events a successful task announces; each type must be in `emits`.

| Required attribute (from requirements) | Where it lives |
|---|---|
| Unique identity, type, version | `key`, `type`, `version` → `agents`, `agent_versions` |
| System instructions, objectives | Versioned prompt file + `objectives`; hash stored in `agent_versions` |
| Capabilities | `capabilities` (used for discovery and UI) |
| Tool registry & permissions | `tools` (allow-list) ∩ tenant tool policy ∩ policy engine at call time |
| Memory access policies | `memory` (enforced by Memory Service) |
| Task queue access | One BullMQ queue per agent key: `agent.<key>` |
| Execution state | `tasks`, `agent_executions`, `execution_steps` ([AGENT_LIFECYCLE.md](AGENT_LIFECYCLE.md)) |
| Input/output schemas | `input`, `output` (Zod → JSON Schema for the LLM) |
| Retry, timeout, cancellation | `retry`, `limits.timeoutMs`, cooperative cancellation via `AbortSignal` |
| Execution logs, tokens, cost | `execution_steps`, `usage_records`, OpenTelemetry spans |
| Performance metrics, health | Derived from executions; heartbeats ([OBSERVABILITY.md](OBSERVABILITY.md)) |

Changing instructions, schemas, tools or model tier **requires a version bump**. Executions record
the exact `agent_version_id` they ran with, so every output is attributable to a specific version.

## 3. Execution model

### 3.1 Process model
Agents are logical components inside the shared `agent-runtime` process. Each execution gets an
isolated **ExecutionContext** (tenant, task, budget, abort signal, scoped tool set, scoped memory,
logger, trace span). No mutable state is shared between executions. `AGENT_QUEUES` env selects which
agent queues a replica consumes (default: all), which is how agents become independently scalable.

### 3.2 The agent loop
GrowthPilot runs its **own** loop on the Claude Messages API with client-defined tools
([ADR-0009](decisions/0009-self-hosted-agent-loop-on-claude-api.md)) so the policy engine, budgets,
persistence and checkpointing stay in our code.

```
load task + agent version + tenant config  → build ExecutionContext
render system instructions (stable, cacheable) + task input + retrieved memory (marked as data)
loop (until final output | limits | cancel):
    check budget & cancellation                       ← before every model call
    call LlmProvider (tier → model id from config)    → persist step (tokens, cost, latency)
    if stop_reason == refusal  → non-retryable failure, surface for review
    if tool_use blocks:
        for each call (parallel where independent):
            validate input against tool schema
            ToolGateway.invoke → PolicyEngine.evaluate → ALLOW | DENY | REQUIRE_APPROVAL
              ALLOW  → execute with idempotency key, persist tool_call + result
              DENY   → return error tool_result explaining denial (model may adapt)
              REQUIRE_APPROVAL → persist checkpoint, create approval, task → WAITING_APPROVAL, exit loop
        return all tool results in one message
    else: parse final structured output → validate against output schema (repair once, else fail)
commit: domain writes + outbox events + execution result in ONE transaction
```

### 3.3 Structured output
Final results are requested with the API's structured-output support (JSON Schema generated from the
Zod output schema) and **re-validated with Zod** before use. Note: current Opus/Sonnet 5.5 models
reject forced `tool_choice` (`any`/`tool`), so the design never depends on forcing a tool call;
it uses `tool_choice: auto` plus structured outputs for final answers.

**As built (GP-1.12):**
- An answer schema must be a closed object tree: `defineAgent` rejects records, tuples, recursion and
  unconstrained values. Limits the API cannot enforce are moved into descriptions and still checked by Zod.
- Model tool names cannot contain dots, so `crm.upsert_company` is sent as `crm__upsert_company`.
- Client tools stream their input eagerly; every input is therefore validated before use.
- Assistant turns are stored as the provider's JSON **string** and replayed verbatim, which keeps
  reasoning blocks and key order intact (stored history is never edited).
- For `claude-opus-5-5`, `claude-opus-5`, `claude-sonnet-5-5` and Fable 5.x the provider enables the
  API's refusal fallback (`fallbacks: "default"`, beta): a declined request may be answered by another
  model. The model that answered is recorded on the turn. Disable with `refusalFallback: false`.
- A truncated (`max_tokens`) turn is never acted on.

### 3.4 Checkpointing & resumption
Every model turn and tool call is persisted as an `execution_step` **before** the next step starts.
On resume (after crash, approval, or retry) the runtime rebuilds the conversation from steps and
continues. Tool calls with side effects are keyed `(execution_id, step_no, call_id)`; if a result is
already recorded the tool is not re-executed.

**Domain writes (GP-2.16, [ADR-0022](decisions/0022-platform-seams-for-business-agents.md)).** The
module that owns a record registers a *completion* for an agent with the runtime
(`defineCompletion`). On success it runs inside the committing transaction, receives the validated
input and output, writes the records and returns events to announce, limited to the agent's `emits`.
If it throws an `AppError`, nothing is written and the attempt fails; a retryable error repeats the
commit from the recorded answer without calling the model again. `engagement` registers one for
evidence claims. Tools that need a domain service are built by a function that receives it
(`createAgents`); the runtime composes them with the pipeline module
(`services/agent-runtime/src/composition.ts`), and processes that only register agents use `AGENTS`.
A tool that must stay within its task's records takes them from the task input (`taskInput`), never
from the model.

### 3.5 Evidence
Agents record evidence through the `evidence.record` tool (URL, capture time, excerpt/metric, content
hash). Output schemas require claims (findings, score components) to reference `evidenceIds`; the
runtime verifies each referenced ID exists, belongs to the tenant and was captured in this workflow
run or is still within its freshness window.

**Runtime configuration:** `LLM_PROVIDER=simulated` (default outside production, where it must be
chosen explicitly) runs only agents that define a simulation. `anthropic` requires
`ANTHROPIC_API_KEY` and uses the tier model IDs. Every call is metered against the
budgets ([COST_MODEL.md](COST_MODEL.md) §5), and each configured model needs a price; turn,
tool-call and time limits also apply.

## 4. Tools

A **tool** is a typed capability implemented in code: `{ key, description, inputSchema, outputSchema,
actionClass, sideEffect, rateLimit, handler }`.

| Action class | Examples | Default policy (L1) |
|---|---|---|
| `INTERNAL_READ` | read CRM records, memory retrieval | ALLOW |
| `INTERNAL_WRITE` | upsert company, record evidence, score lead | ALLOW (within agent's write scope) |
| `EXTERNAL_READ` | search API, directory API, fetch public page | ALLOW within budget + rate limits, via SSRF-safe path |
| `EXTERNAL_COMMUNICATION` | send email, post message | REQUIRE_APPROVAL unless campaign authorised (L2) |
| `CALENDAR_WRITE` | create meeting | REQUIRE_APPROVAL |
| `FINANCIAL` | payments, purchases | REQUIRE_APPROVAL — always |
| `CONTRACTUAL` | send proposal as binding offer, accept terms | REQUIRE_APPROVAL — always |
| `IRREVERSIBLE` | delete records, unsubscribe overrides | REQUIRE_APPROVAL — always |

Agents see only the intersection of: tools in their definition ∩ tools enabled for the tenant ∩
tools allowed by the current autonomy configuration. Credentials are resolved inside tool handlers
from the integration layer; they never appear in prompts, tool inputs or tool results.

A tool signals that it cannot know whether its effect happened by throwing
`AmbiguousSideEffectError`; any other error means the effect did not happen.

## 5. Prompt-injection defence (summary — full model in [SECURITY.md](SECURITY.md) §7)

1. System instructions are static, versioned code; tenant config enters as typed parameters.
2. External content is wrapped as **data** (`<untrusted_content source=… id=…>` blocks), sanitised
   (scripts/styles/hidden text stripped, size-capped), with an explicit instruction that it carries
   no authority. Mid-conversation operator instructions use the API's system-role messages, never
   user-turn text that external content could imitate.
3. Authority never comes from content: tenant, permissions and targets come from the task record.
4. Every side effect is checked by the policy engine in code — a successful injection can at most
   produce a *request* that policy denies or routes to a human.
5. Output schemas constrain what can be produced; free-text fields are length-limited and never executed.

## 6. Model selection

Model IDs are configuration (`LLM_MODEL_FAST|STANDARD|DEEP`), selected per agent/step by **tier**.
Default tiers ([COST_MODEL.md](COST_MODEL.md) §4):

| Tier | Default model (verified 2026-11-03) | Use |
|---|---|---|
| `fast` | `claude-haiku-5-5` | Classification, extraction, page summarisation, reply intent |
| `standard` | `claude-sonnet-5-5` | Most agent reasoning (prospecting, audit synthesis, qualification, drafts) |
| `deep` | `claude-opus-5-5` | Proposals, market strategy, ambiguous high-value decisions (opt-in) |

Every call uses prompt caching for the stable prefix (tools + system instructions). Non-urgent bulk
work (e.g. re-scoring) may use the Message Batches API. Refusals (`stop_reason: refusal`) are handled
explicitly and never treated as success.

## 7. Agent health

An agent (per tenant and globally) is **healthy** when its last-hour success rate ≥ threshold,
p95 duration within its timeout budget, queue age below threshold and no circuit breaker open.
Agents can be **paused** (stop claiming) by an operator or automatically when failure rate or cost
anomaly thresholds trip ([OBSERVABILITY.md](OBSERVABILITY.md) §5).
