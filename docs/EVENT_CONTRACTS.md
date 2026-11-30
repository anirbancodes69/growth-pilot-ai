# GrowthPilot AI — Event Contracts

**Doc version:** 0.3.0 · **Last reviewed:** 2026-12-01 · **Status:** envelope, compatibility check, publishing, relay and routing IMPLEMENTED (GP-1.10, 1.17); `DIAGNOSTIC_COMPLETED`, the approval events, `BUDGET_THRESHOLD_REACHED`, `REPLY_RECEIVED`, `CONTACT_SUPPRESSED` and `EVIDENCE_EXTRACTED` are published; other events DOCUMENTED · **Authoritative for:** event envelope, event catalogue, delivery semantics, schema evolution

Related: [ORCHESTRATION.md](ORCHESTRATION.md) · [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §4.5 · [ADR-0006](decisions/0006-transactional-outbox.md) · [ADR-0012](decisions/0012-zod-schema-language.md)

Schemas are Zod definitions in `packages/contracts/src/events/`; add each new event version to
`EVENT_DEFINITIONS` so it is validated by `parseEvent` and snapshotted. This document is the
human-readable contract; the Zod schemas are the executable contract.

## 1. Envelope (v1)

```ts
type EventEnvelope<TType extends string, TPayload> = {
  eventId: string;          // UUIDv7, globally unique; idempotency key for consumers
  eventType: TType;         // e.g. 'PROSPECT_DISCOVERED'
  schemaVersion: number;    // integer major version of the payload schema for this eventType
  tenantId: string;         // UUID; consumers MUST process under this tenant context only
  occurredAt: string;       // ISO-8601 UTC timestamp when the fact happened
  source: {                 // producer identity
    kind: 'agent' | 'user' | 'system' | 'integration';
    agentKey?: string;      // when kind = 'agent'
    agentVersion?: string;
    executionId?: string;
    userId?: string;        // when kind = 'user'
  };
  correlationId: string;    // workflow run ID (or root request ID) shared by the whole chain
  causationId: string | null; // eventId or taskId that directly caused this event
  entityRefs: Array<{ type: EntityType; id: string }>; // e.g. [{type:'company', id}, {type:'lead', id}]
  payload: TPayload;        // minimal facts + references; never secrets; PII only if necessary
};
```

**Payload rules:** reference entities by ID instead of copying records; include only fields a
consumer needs to decide whether to act; no credentials; no raw external content (store it as
evidence and reference `evidenceIds`).

## 2. Catalogue

| Event | v | Producer | Consumers (subscriptions) | Key payload fields | Phase |
|---|---|---|---|---|---|
| `MARKET_OPPORTUNITY_DISCOVERED` | 1 | market_intelligence | Operator UI; prospecting (if run auto-chains) | `reportId`, `segment {industry, geography}`, `score`, `evidenceIds[]` | 5 |
| `PROSPECT_DISCOVERED` | 1 | prospecting | website_audit; lead_qualification (no-website path) | `companyId`, `leadId`, `website?`, `discoverySource`, `evidenceIds[]` | 2 |
| `WEBSITE_AUDIT_REQUESTED` | 1 | system (Task Service, when an audit task is created by subscription or by an operator) | UI / analytics (informational — the audit task itself is dispatched via its queue) | `companyId`, `url`, `auditProfile`, `taskId` | 2 |
| `WEBSITE_AUDIT_COMPLETED` | 1 | website_audit | lead_qualification | `auditId`, `companyId`, `findingCounts {critical, major, minor}`, `overallScore` | 2 |
| `LEAD_QUALIFIED` | 1 | lead_qualification | outreach (Phase 3, if campaign); UI review queue | `leadId`, `score (0–100)`, `tier (A/B/C)`, `qualificationId` | 2 |
| `LEAD_DISQUALIFIED` | 1 | lead_qualification | Growth Analyst (analytics) | `leadId`, `reasonCodes[]`, `qualificationId` | 2 |
| `OUTREACH_DRAFT_CREATED` | 1 | outreach | Approval flow / UI | `messageId`, `campaignId?`, `leadId`, `channel` | 3 |
| `DIAGNOSTIC_COMPLETED` | 1 | system_diagnostic | system_diagnostic (follow-up) | `taskId`, `message`, `followUps` | 1 |
| `BUDGET_THRESHOLD_REACHED` | 1 | system (meter) | None yet; notifications later | `scope`, `thresholdPercent (80/100)`, `limitMicros`, `spentMicros`, `workflowRunId?`, `agentKey?` | 1 |
| `APPROVAL_REQUESTED` | 1 | system (approval service) | Notifications | `approvalId`, `actionClass`, `subjectRef`, `expiresAt` | 1 |
| `APPROVAL_RESOLVED` | 1 | system (approval service) | None yet: the task is resumed or cancelled in the same transaction | `approvalId`, `decision`, `taskId` | 1 |
| `MESSAGE_APPROVED` | 1 | system (approval service) | outreach (send step) | `messageId`, `approvalId` | 3 |
| `MESSAGE_SENT` | 1 | outreach (tool gateway) | engagement (tracking), growth_analyst | `messageId`, `providerMessageId`, `sentAt` | 3 |
| `REPLY_RECEIVED` | 1 | conversation ingestion (a person’s import; mailbox sync later) | engagement, one chain per message | `conversationId`, `messageId`, `contactId?` | 2 |
| `CONTACT_SUPPRESSED` | 1 | suppression (system for a rule's opt-out; engagement for one it reads; user for a manual contact entry) | None yet; sending checks the list itself (DI-4) | `contactId`, `reason (OPT_OUT/MANUAL)`, `sourceMessageId` (null if manual). Address and domain entries announce nothing | 2 |
| `EVIDENCE_EXTRACTED` | 1 | engagement | None yet | `conversationId`, `messageId`, `claimIds[]` (added by this extraction), `refusedCount` | 2 |
| `MEETING_REQUESTED` | 1 | engagement | Operator (approval for calendar), proposal | `conversationId`, `proposedTimes[]`, `leadId` | 3 |
| `PROPOSAL_CREATED` | 1 | proposal | Approval flow / UI | `proposalId`, `dealId`, `totalMicros`, `currency` | 4 |
| `DEAL_WON` | 1 | user / system | growth_analyst | `dealId`, `valueMicros`, `currency` | 4 |
| `DEAL_LOST` | 1 | user / system | growth_analyst | `dealId`, `reasonCode` | 4 |
| `CAMPAIGN_ANALYSED` | 1 | growth_analyst | UI; outreach (recommendations as proposals, never auto-applied in L1) | `campaignId`, `reportId`, `recommendationIds[]` | 4 |

`LEAD_DISQUALIFIED` and `APPROVAL_RESOLVED` extend the initial list: a negative qualification and a
generic approval outcome are distinct facts that consumers need; overloading `LEAD_QUALIFIED` or
`MESSAGE_APPROVED` would force consumers to inspect payloads to decide what happened.

Task lifecycle changes are **not** domain events; they are state in `tasks` and are streamed to the
UI from read models.

## 3. Ownership

Each event type has exactly **one producing module** (table above). Only the producer may append it;
the outbox append API checks `eventType ∈ producer.emits` (agents declare `emits`).

## 4. Delivery guarantees

- **At-least-once** delivery via transactional outbox ([ADR-0006](decisions/0006-transactional-outbox.md)).
- **No global ordering.** Per-entity ordering is not guaranteed either; consumers must tolerate
  out-of-order events (use `occurredAt` and current DB state, not event order, to decide).
- **Retries:** event-router failures retry with backoff (max 10); then the consumption is marked
  `FAILED` and appears on the dead-letter dashboard.
- **Duplicates:** consumers dedupe on `(tenant_id, event_id, consumer)` in `event_consumptions`; downstream task
  creation additionally dedupes on `dedupe_key`.
- **Retention:** events retained 2 years (they double as the domain event log); published flag
  enables relay cleanup without deletion.

## 5. Schema evolution

| Change | Allowed in same `schemaVersion`? |
|---|---|
| Add optional payload field | Yes |
| Add new event type | Yes (new contract + tests) |
| Add a value to a vocabulary marked `x-growable` (the entity types of `entityRefs`) | Yes. The value may appear only in event types or versions introduced with it or later ([ADR-0022](decisions/0022-platform-seams-for-business-agents.md)) |
| Remove/rename field, change type or meaning, make optional → required | **No** — bump `schemaVersion` |

Breaking change procedure: add `vN+1` schema; producer emits `vN+1`; consumers accept both `vN` and
`vN+1` for one release (upcaster function `vN → vN+1` in contracts); remove `vN` support only after
no `vN` events remain unconsumed. Contract tests ([TESTING_STRATEGY.md](TESTING_STRATEGY.md) §5)
fail CI if a schema changes incompatibly without a version bump (`make contracts-check`; other enum changes, removals from a growable one, and tightened or loosened limits also count as breaking).
