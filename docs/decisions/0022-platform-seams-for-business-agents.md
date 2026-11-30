# ADR-0022: Platform seams for business agents

- **Status:** Accepted
- **Date:** 2026-11-30
- **Refines:** [ADR-0006](0006-transactional-outbox.md), [ADR-0012](0012-zod-schema-language.md) · **Addresses:** audit findings C2–C5

## Context
The control plane was built with one diagnostic agent. Business agents need four things it did not
allow ([audit](../audits/2026-11-30-growth-pipeline-audit.md) §7):

- a reply, imported by a person or an integration, must start work (C2);
- a second reply in one conversation must not be taken for a repeat of the first (C3);
- new kinds of record must be referable in events without breaking published contracts (C4);
- a successful task must write domain records together with its events (C5).

## Decision

**Chains.** A subscription declares which events it answers. `continue` (the default) answers events a
task caused, whoever produced them, and creates a follow-up under the loop guards. `start` answers
only events that no task caused and no agent produced, and creates a root task. An agent therefore
cannot reach a new chain, and so cannot escape the depth, cycle and size limits.

**Keys.** The task created for an event is unique per subscription, entity and payload version. A
subscription for replies uses the message as its entity, so each inbound message gets its own chain.

**Vocabulary.** The entity types of event references may gain values within a contract version. The
schema marks such a vocabulary `x-growable`, and the compatibility check accepts additions to it, never
removals. A new value may appear only in event types or versions introduced with it or later, because
a consumer rejects an event it cannot validate. Every other change to a vocabulary still needs a new
version; a campaign budget scope will therefore be `BUDGET_THRESHOLD_REACHED` version 2.

**Domain writes.** The domain module that owns a record registers a *completion* for an agent with the
runtime. It runs inside the transaction that records the success, and returns further events to
announce, limited to the types the agent declares. If it refuses with an `AppError`, nothing is
written and the attempt fails, to be repeated only if the error is retryable. Tools that need a domain
service receive it as an argument of the function that builds them; the agent definition itself, and
so its version, does not depend on what is passed in.

**Domain module.** Pipeline records are owned by a package, `@growthpilot/pipeline`, used by both the
API and the runtime.

## Alternatives considered
| Option | Why not |
|---|---|
| Let any non-agent event start a chain, even one a task caused | A task could cause a platform event (an approval request) that starts a new chain, without limit |
| New event versions for every new entity type | Every event contract embeds the list, so each addition would version all of them |
| Replace the entity type with free text | Loses validation of what an event refers to |
| Domain writes through tool calls only | A failure after the call leaves records for a task that did not succeed |
| A handler on the agent definition | The agent SDK would depend on the database, and behaviour versions on infrastructure |

## Consequences
+ Replies and campaign actions can start work without weakening the loop guards.
+ Domain records, events and task success cannot disagree.
− A new entity type changes the input schema of `tasks.request`, so agents with that tool need a new
  version (the diagnostic agent became 1.3.0).
− Chains started by events are bounded by import limits and budgets, not by loop guards.
