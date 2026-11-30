# Production Agent: Engagement (`engagement`)

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Status:** DOCUMENTED; ingestion and opt-out detection IMPLEMENTED outside the agent (GP-2.18, 2.19) · **Phase:** 2 (evidence extraction, GP-2.20), reply handling later

Security: [../SECURITY.md](../SECURITY.md) §7, §9 (email content isolation).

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
