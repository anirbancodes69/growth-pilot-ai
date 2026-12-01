# GrowthPilot AI — Growth Pipeline Plan (Autonomous Pipeline + Mom Test Intelligence)

**Doc version:** 0.5.0 · **Last reviewed:** 2026-12-01 · **Status:** D1–D8 accepted 2026-11-30; DI-0 done; DI-1 IMPLEMENTED with scripted models (GP-2.22 in review); no real model measured; later phases DOCUMENTED · **Authoritative for:** growth pipeline requirements and the DI phase plan

Related: [audit](audits/2026-11-30-growth-pipeline-audit.md) · [PRD.md](PRD.md) · [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) · [TASKS.md](TASKS.md) · [AUTONOMY_POLICY.md](AUTONOMY_POLICY.md) · [DECISIONS.md](DECISIONS.md)

## 1. How to use this document

Before starting a DI phase:

1. Read §2–4 (what must always hold), then the phase in §6.
2. Read the audit findings the phase lists (`C1`–`C19`, audit §7) and the proposed design (audit §9).
   The audit describes commit `61f60d8`; check each finding against the current code.
3. Confirm the decisions the phase needs (§7) have an owner answer. Do not assume the recommendation.
4. Create the phase's engineering tasks in [TASKS.md](TASKS.md) (status lives only there) and an
   implementation plan.

At the end of a phase, update this document if scope or order changed.

The MVP is this pipeline ([ADR-0021](decisions/0021-evidence-first-growth-pipeline.md)); its
acceptance criteria are [PRD.md](PRD.md) §5.

## 2. Objective and boundaries

GrowthPilot AI is an automated, end-to-end growth pipeline, not a manual research application. The
user should not have to find or research prospects, qualify leads, write outreach, analyse replies,
identify customer problems, keep validation spreadsheets, track buying intent or write campaign
reports. The system automates these and asks for approval only at configured checkpoints.

It should discover prospects, research them, run approved outreach, understand conversations, collect
evidence, identify real buying commitments and recommend the next action, with minimal human
intervention and explicit control over consequential external actions.

**Always:**

- Audit existing code first; extend existing abstractions.
- Deterministic code owns workflow transitions, approval enforcement, authorisation, budgets, rate
  limits, suppression, status, metrics, audit records and commercial-conversion verification.
- Models do language work only: understanding, extraction, classification, question generation,
  summaries and recommendations. Every output is schema-validated.
- Processing is idempotent and retry-safe; an incoming message is never processed twice.

**Never:**

- Rebuild working functionality, add duplicate agents or services, a second workflow engine or
  unnecessary microservices.
- Bypass security, policy or approval controls.
- Invent external integrations.
- Fabricate prospect information, customer statements, spending or commitments.
- Scrape or contact people in breach of platform rules, privacy requirements or law.
- Build speculative features without recording the assumptions.

## 3. Requirements by stage

| Stage | Requirements |
|---|---|
| 1 Campaign configuration | The user defines the business or product, target segment, geography, offer and value proposition, objective, budget and outreach limits, success criteria and approval mode. The system produces a structured campaign and validation hypotheses |
| 2 Prospect discovery | Discover and enrich prospects, analyse websites, identify business characteristics, match the ICP, score, and store evidence for each qualification. Verified facts stay distinct from model inferences |
| 3 Customer research | Research each prospect before contact. Generate discovery questions from segment and hypotheses (rules in §4.1) |
| 4 Outreach | Personalised, relevant drafts that focus on discovering existing problems, include discovery questions, make no unsupported claim, never present an inferred problem as verified and avoid aggressive sales language. Existing channels only |
| 5 Approval checkpoint | Use the existing approval engine with modes in §4.4. Record actor, time, decision and action details. No agent can bypass approval |
| 6 Conversations | After an approved send: monitor replies, link them to prospect, campaign and conversation, classify, detect questions and objections, suggest follow-ups and further discovery questions, suppress immediately on opt-out, prevent duplicate or inappropriate follow-ups. No follow-up without authorisation |
| 7 Evidence extraction | Reusable capability extracting evidence from conversations (§4.2) |
| 8 Buying intent | Evidence-based intent and commitment tracking (§4.3) |
| 9 Validation intelligence | Records for campaigns, segments, ICPs, hypotheses, prospects, conversations, evidence, commitments, experiments, insights and outcomes. Per hypothesis: statement, initial and updated confidence, supporting, contradicting and missing evidence, next experiment. Identify repeated problems, common alternatives, spending patterns, objections, segment differences, willingness to pay and rejection reasons. Recommendations come from collected evidence, not model opinion |
| 10 Reporting | Prospects discovered and qualified, outreach approved, messages sent, replies, conversations analysed, problem signals, existing spending, meetings, decision-maker introductions, paid pilot commitments, payments, opt-outs, conversion rates. Raw counts, model classifications and verified commercial outcomes shown apart. Recommend the next action |

## 4. Rules

### 4.1 Discovery questions (The Mom Test)

Ask about actual past behaviour, specific incidents, existing workflows, current alternatives, actual
spending and operational problems. No leading questions, no premature feature pitch. Compliments and
hypothetical interest are not demand.

### 4.2 Evidence

Types: `PROBLEM_SIGNAL`, `PAST_BEHAVIOUR`, `CURRENT_WORKFLOW`, `EXISTING_ALTERNATIVE`,
`CURRENT_EXPENDITURE`, `OPERATIONAL_IMPACT`, `OBJECTION`, `COMPLIMENT`, `HYPOTHETICAL_INTEREST`,
`FEATURE_REQUEST`, `DECISION_MAKER_SIGNAL`, `COMMITMENT`, `ADVANCEMENT`, `OPT_OUT`.

Each record holds type, original source text, source conversation and message, prospect, campaign,
timestamp, confidence, explanation, stated or inferred, related hypothesis and verification status.
An inference is never silently turned into a verified fact. Every insight traces back to its
original conversation.

### 4.3 Buying intent

| Signal | Interpretation |
|---|---|
| Compliments the idea | Very weak |
| Says they might use it | Very weak |
| Requests information | Weak |
| Shares a real business problem | Problem evidence |
| Books a meeting | Moderate commitment |
| Introduces a decision-maker | Strong commitment |
| Shares operational data for a pilot | Strong commitment |
| Agrees to a paid pilot | Very strong commitment |
| Makes a payment | Verified commercial commitment |

This is not a weighted score. Keep problem evidence, interest, commitment, advancement and actual
commercial conversion separate. A positive reply is not by itself a qualified buying signal.

### 4.4 Approval modes

| Mode | Behaviour |
|---|---|
| `AUTOPILOT` | Executes previously authorised workflows within budgets, rate limits, suppression and policy. Never exceeds granted permissions |
| `APPROVAL_REQUIRED` | Prepares actions, pauses at configured checkpoints, executes only what was approved |
| `MANUAL` | Produces recommendations and drafts and waits for explicit human action |

External communication always respects authorisation. Campaign launch, new channels, material offer
changes and consequential actions follow their approval policies. The hard rules in
[AUTONOMY_POLICY.md](AUTONOMY_POLICY.md) §2 still apply. How the modes map onto the engine: audit §4.

### 4.5 Safety and reliability

Authorisation checks, configurable approvals, consent and opt-out, suppression lists, rate limits,
campaign spending limits, audit logs, tenant isolation, data access control, secret management, retry
limits, idempotency and visible failures.

## 5. Interface and engineering requirements

**Screens** (extend the console; no large dashboard before the data is reliable):

| Screen | Content |
|---|---|
| Campaign overview | Status, pipeline progress, metrics, next actions |
| Approval inbox | Pending actions, message preview, prospect context, supporting evidence, approve and reject, history |
| Customer intelligence | Conversation history, evidence, verified and inferred facts, signals, objections, commitments |
| Hypothesis tracker | Assumptions, evidence for and against, confidence changes, next experiments |
| Campaign insights | Segment findings, problem patterns, willingness-to-pay evidence, funnel |

**Events:** include success, failure, rejection, cancellation and opt-out. Requested lifecycle,
mapped to repository names in audit §9.4: discovered → qualified → research → draft → approval →
sent → reply → evidence → signal → next action → commitment → insight.

**Engineering:** existing conventions, frameworks and libraries; no unnecessary dependencies; safe
migrations; unit, integration and end-to-end tests; structured logging; updated API, architecture,
README and task documents; backward compatibility where possible. A task is not complete until its
tests pass ([../CLAUDE.md](../CLAUDE.md) §Definition of done).

## 6. Phases

Work in small, testable phases, in this order unless a decision in §7 changes it. Tests for a
scenario arrive with the phase that creates the behaviour.

| Phase | Scope | Stages | Findings to close | Decisions | Scenarios to test |
|---|---|---|---|---|---|
| **DI-0** Alignment | Merge PR #11; owner decisions; ADRs for re-sequencing and platform seams; reconcile PRD and roadmap; task IDs | — | C1 | D1–D8 | — |
| **DI-1** Evidence foundation | Platform seams; minimal campaign, prospect, conversation, message, evidence and suppression tables; import through the API; deterministic opt-out; extraction in `engagement`; quote verification; human confirm or reject; one conversation and evidence screen; extraction and injection datasets | 6 (ingestion), 7 | C2–C7, C9, C13, C15, C16 (C12 before any real model use) | D1–D3, D6, D7 | Actual problem evidence; compliment without demand; hypothetical interest; opt-out; duplicate incoming message; worker retry |
| **DI-2** Discovery intelligence | Campaign setup, hypotheses, question generation and checks, segment-aware research from stored data | 1, 3, 9 (hypotheses) | — | — | Leading, hypothetical or pitching questions are refused |
| **DI-3** Conversation intelligence | Reply classification, objections, commitments, intent tracks, follow-up suggestions, hypothesis confidence rules | 6 (analysis), 8, 9 | C14 | Confidence thresholds | Negative reply; paid pilot commitment |
| **DI-4** Orchestration and outreach | Drafting; mail send and read ports with fake and Mailpit adapters; modes, authorisation, send caps and windows, campaign limits, suppression check at send, policy version bump; notifications; stop on reply | 4, 5, 6 (send, read) | C8, C10, C11, C17, C18 | D3, D5, OD-011 | Rejected approval; failed external integration |
| **DI-5** Dashboard and analytics | SQL metrics, §5 screens, insights and next-action recommendations | 9 (insights), 10 | — | — | Counts, classifications and recorded outcomes shown apart |
| **DI-D** Automated discovery | GP-2.02, 2.03 and 2.06–2.09: provider, web-inspector, prospecting, audit, qualification | 2, 3 (automatic) | — | D4, OD-002, OD-009 | Verified facts distinct from inferences; injected web pages |
| **DI-6** End-to-end validation | The whole lifecycle with mock prospects and conversations | All | Any still open | — | Successful campaign, plus all scenarios above together |

**Tasks and progress** (status only in [TASKS.md](TASKS.md)):

| Phase | Tasks | Findings addressed so far |
|---|---|---|
| DI-0 | GP-2.15 | C1 |
| DI-1 | GP-2.16–2.22 | GP-2.16: C2–C5; GP-2.17: C13, C15 (partly: synthetic data only); GP-2.19: C9 (ingestion part; holding follow-ups comes with sending in DI-4); GP-2.20: C6, C7; GP-2.22: C16 (datasets, harness and injection corpus; no real model measured) |
| DI-2 to DI-6, DI-D | Broken down when the previous phase is in review; DI-D is GP-2.01–2.12 | — |

DI-D is not a condition of the MVP (D4, D8): it follows DI-4 and DI-6 does not wait for it.

C19 (vulnerable production images) must be closed before any deployment. Real mail (provider adapter,
credentials, sending domain; OD-003, OD-007) and live model runs (OD-005) are separate steps that need
the owner's explicit approval.

The eleven required end-to-end scenarios are: successful campaign, negative reply, compliment without
demand, hypothetical interest, actual problem evidence, paid pilot commitment, opt-out, rejected
approval, duplicate incoming message, worker retry and failed external integration.

## 7. Decisions

Answered by the owner on 2026-11-30 by accepting the recommendations; also listed in
[DECISIONS.md](DECISIONS.md). OD-005 (monthly budget), OD-013 (retention), OD-003, OD-007 and OD-011
are still open.

| ID | Question | Answer (2026-11-30) |
|---|---|---|
| D1 | Evidence first on imported data, or automated discovery first? | Evidence first |
| D2 | Extend the documented agents rather than add new ones? | Yes |
| D3 | First channel? | Fake and Mailpit adapters plus manual import; real provider with OD-003 |
| D4 | Where does automated discovery sit? | After DI-4 |
| D5 | How far may autopilot go at first? | Off by default; every message approved; later, first messages only |
| D6 | Live Claude API trials, and the monthly limit (OD-005)? | Not before DI-1 passes with fakes and SR-18 and SR-29 are closed; the limit is not set |
| D7 | Real conversations in DI-1, and retention (OD-013)? | Synthetic data until retention and deletion are decided |
| D8 | Does this replace the MVP definition (PRD §5)? | Yes |

## 8. Report at the end of the work

Initial audit; architecture changes; database entities; APIs; agents and workflows; approval
lifecycle changes; frontend changes; tests run and results; remaining gaps; exact commands to run the
application. Completed, partial and recommended work stay clearly separated.
