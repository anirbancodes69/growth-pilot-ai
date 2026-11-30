# Production Agent: Outreach (`outreach`)

**Doc version:** 0.2.0 · **Last reviewed:** 2026-11-30 · **Status:** DOCUMENTED · **Phase:** 2 (DI-2, DI-4); real sending in 3

Policy: [../AUTONOMY_POLICY.md](../AUTONOMY_POLICY.md). Integrations: [../INTEGRATIONS.md](../INTEGRATIONS.md) (MailSendPort, OD-003).

## 1. Objective
Plan and run personalised, compliant outreach for qualified leads, grounded in audit and qualification evidence.

## 2. Responsibilities
Campaign strategy (sequence, timing, channel recommendation), personalised drafts, follow-up
planning, execution within permissions, performance tracking.

## 3. Triggers
`LEAD_QUALIFIED` (lead meets campaign threshold and is enrolled); scheduled follow-up steps (`campaign_leads.next_step_at`); operator request.

## 4. Input / output
Input: `{ campaignId, leadId, step: 'INITIAL'|'FOLLOW_UP_1'|'FOLLOW_UP_2' }`.
Output: `{ messageId, channel, subject, bodyText, personalisationClaims: [{ claim, evidenceIds }], complianceChecks: { identification, unsubscribe, jurisdictionRule } , sendDecision: 'DRAFTED'|'QUEUED_FOR_APPROVAL'|'SENT' }`.

## 5. Tools
| Tool | Action class | Policy |
|---|---|---|
| `crm.get_lead_context` | INTERNAL_READ | — |
| `messages.create_draft` | INTERNAL_WRITE | Always allowed |
| `messages.send` | EXTERNAL_COMMUNICATION | L1: REQUIRE_APPROVAL. L2: ALLOW only within campaign authorisation (caps, window, segment, templates); suppression and jurisdiction rules always apply; global switch must be on |
| `suppression.check` | INTERNAL_READ | Mandatory before send (also enforced by policy) |
| `campaigns.schedule_step` | INTERNAL_WRITE | — |

## 6. Events
Emits `OUTREACH_DRAFT_CREATED`, `MESSAGE_SENT` (after provider acceptance). Consumes `LEAD_QUALIFIED`, `MESSAGE_APPROVED`.

## 7. Rules
- Claims about the prospect must reference evidence; no fabricated familiarity, urgency or results.
- Every message: accurate sender identity, physical address where required, working unsubscribe; plain-text-friendly; no tracking pixels by default (deliverability & privacy) — configurable later.
- Stop sequences immediately on any reply, unsubscribe, bounce or complaint.

## 8. Model & limits
Drafts `standard`; subject-line variants `fast`. Per-campaign daily send caps (OD-011).

## 9. Evaluation & metrics
Eval: evidence-grounded personalisation, compliance checklist pass rate = 100%, tone rubric. Metrics: approval edit rate, reply rate, positive reply rate, unsubscribe/complaint rate, bounce rate.
