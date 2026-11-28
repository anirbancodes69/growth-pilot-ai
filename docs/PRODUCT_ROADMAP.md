# GrowthPilot AI — Product Roadmap

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Status:** DOCUMENTED · **Authoritative for:** product-level sequencing and rationale

Engineering detail (tasks, dependencies, exit criteria) lives in [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).
No completion dates are committed; sequencing is by dependency and value.

## Guiding sequence

Value for customer zero first, without closing doors for SaaS:

```
Phase 0  Foundation        → decisions, docs, Docker infra, standards
Phase 1  Core platform     → control plane that can run *any* agent safely
Phase 2  First agents (MVP)→ find, audit and qualify leads with evidence   ← first real value
Phase 3  Sales workflows   → approved outreach + reply handling             ← first revenue impact
Phase 4  Commercial        → proposals + analytics                          ← closes the loop to revenue
Phase 5  Advanced autonomy → schedules, feedback loops, L2/L3 autonomy
Phase 6  SaaS readiness    → hardening, billing, onboarding, production ops
```

## Phase themes and user outcomes

| Phase | User outcome | Agents | Key product risks addressed |
|---|---|---|---|
| 0 | Clear plan the operator trusts | — | Building the wrong thing; architectural dead ends |
| 1 | Operator can sign in, see agents, run a diagnostic task, watch it execute and recover | (diagnostic agent only) | Unreliable/unsafe runtime |
| 2 | "Give me 20 qualified leads for dental clinics in Manchester with weak websites" works end-to-end and is reviewable | Prospecting, Website Audit, Lead Qualification | Lead quality, evidence quality, API access/cost |
| 3 | Operator approves drafts; authorised campaigns send within rules; replies are triaged | Outreach, Engagement | Deliverability, legal compliance, reputation |
| 4 | Interested replies turn into proposals; operator sees cost per client won | Proposal, Growth Analyst | Pricing mistakes, misleading analytics |
| 5 | Agents run on schedules and improve strategy under controlled feedback loops | Market Intelligence + all | Runaway autonomy/cost, feedback-loop drift |
| 6 | Other businesses can sign up and use GrowthPilot safely | All | Isolation, abuse, billing, operations |

## Why Market Intelligence comes late

Customer zero already knows its services and plausible niches. The Prospecting → Audit →
Qualification chain produces value immediately and generates the data Market Intelligence and the
Growth Analyst later need. Market Intelligence ships in Phase 5 (it may be pulled into Phase 4 if
lead quality data shows niche selection is the bottleneck).

## Commercialisation gates (before tenant #2)

1. Phase 6 security review passed, including cross-tenant penetration tests.
2. Outreach compliance rules legally reviewed per supported jurisdiction (OD-007).
3. Third-party provider terms permit multi-tenant/commercial use for every enabled integration.
4. Billing and usage limits enforced; abuse controls (send caps, domain verification) in place.
5. Backups and restore tested; runbooks exercised.
