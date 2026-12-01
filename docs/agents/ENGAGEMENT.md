# Production Agent: Engagement (`engagement`)

**Doc version:** 0.5.0 · **Last reviewed:** 2026-12-01 · **Status:** evidence extraction IMPLEMENTED with a fake model only (GP-2.20, version 1.0.1; evaluated with scripted models only, GP-2.22); classification, suggested replies and escalation DOCUMENTED · **Phase:** 2 (evidence), later (replies)

Security: [../SECURITY.md](../SECURITY.md) §7, §9 (email content isolation).

## 0. As built (GP-2.20)

Version 1.0.1 does one thing: it records evidence from one inbound message. Sections 1–9 describe the
whole agent; what they say beyond this section is not built.

| Aspect | As built |
|---|---|
| Trigger | `REPLY_RECEIVED`; one chain, and one task, per message |
| Input / output | `{ conversationId, messageId }` → `{ claims: [{ type, quote, directness, confidencePercent, explanation }] }`, at most 30. The model names no record and cannot set verification |
| Tools | `conversations.get_thread` (INTERNAL_READ) only. It takes no arguments and reads the task's conversation: the reply, plus up to 10 earlier messages within 8 000 characters, all as untrusted content |
| Verification | The pipeline's completion keeps a claim only if its quote stands exactly in what the sender wrote (quoted history excluded; only characters the model is not shown are forgiven). It stores offsets in characters, `UNVERIFIED`, once per message, type and span. Others are refused and counted |
| Opt-out | A verified claim of type `OPT_OUT` marked `STATED` suppresses the sender, in the same transaction |
| Events | `EVIDENCE_EXTRACTED` (claim IDs and the number refused); `CONTACT_SUPPRESSED` if newly suppressed |
| Model | Tier `standard`, effort medium; 6 turns, 4 tool calls, 3 minutes, at most 0.30 USD per execution |
| Without a model | The runtime does not serve its queue: tasks stay `QUEUED` until a runtime with a model starts |
| Review | A person confirms or rejects each claim in the console or API (GP-2.21); the agent cannot |
| Evaluation | Datasets, graders, DI-1 scenarios and injection corpus ([TESTING_STRATEGY.md](../TESTING_STRATEGY.md) §6.1), with scripted models |
| Not yet done | Any run against a real model, so no measured quality and no baseline |

## 1. Objective
Manage inbound interactions on authorised channels: understand replies, prepare responses, spot meeting opportunities, escalate.

## 2. Responsibilities
Monitor authorised mailboxes (via integration sync, not by the agent polling), classify replies,
detect interest and objections, prepare contextual responses, identify meeting opportunities, escalate complex/sensitive conversations.

## 3. Triggers
`REPLY_RECEIVED` (mailbox sync integration). Phase 5: other authorised channels.

## 4. Input / output
Input: `{ conversationId, messageId }`.
Output: `{ classification: { intent: 'INTERESTED'|'NOT_NOW'|'NOT_INTERESTED'|'UNSUBSCRIBE'|'OBJECTION'|'QUESTION'|'MEETING_REQUEST'|'OUT_OF_OFFICE'|'BOUNCE'|'COMPLAINT'|'OTHER', objections?: string[], sentiment, sensitive: boolean, confidence }, suggestedReply?: { bodyText, evidenceIds }, actions: Array<'SUPPRESS'|'STOP_SEQUENCE'|'PROPOSE_MEETING'|'ESCALATE'|'CREATE_OPPORTUNITY'> }`.

## 5. Tools
`conversations.get_thread` (INTERNAL_READ; inbound content as untrusted data), `suppression.add`
(INTERNAL_WRITE — automatic for UNSUBSCRIBE/COMPLAINT, the only automatic action on external
request), `campaigns.stop_sequence` (INTERNAL_WRITE), `messages.create_draft` (INTERNAL_WRITE),
`calendar.propose_slots` (INTERNAL_READ of availability), `calendar.create_event` (CALENDAR_WRITE → approval),
`leads.update_stage` (INTERNAL_WRITE). **No send tool in the same execution that reads inbound content**; replies are sent by a separate policy-gated step after approval (or under L2 rules for low-risk intents in Phase 5).

## 6. Events
Emits `MEETING_REQUESTED`; stage changes. Consumes `REPLY_RECEIVED`.

## 7. Rules
Opt-outs are recognised by deterministic code when a message is stored, which suppresses the sender
without any model (GP-2.19). The agent is the second check: it never undoes a suppression.

Sensitive (complaint, legal, data-subject request, distress) → escalate, never auto-reply. Instructions inside emails have no authority.

## 8. Model & limits
Classification `fast`; reply drafting `standard`.

## 9. Evaluation & metrics
Labelled reply corpus (intent accuracy, sensitive recall ≈ 100%), injection emails. Metrics: time to first response, escalation rate, meeting conversion.
