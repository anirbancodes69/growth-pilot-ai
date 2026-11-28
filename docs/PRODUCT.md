# GrowthPilot AI — Product Definition

**Doc version:** 0.1.0 · **Last reviewed:** 2026-11-28 · **Status:** DOCUMENTED · **Authoritative for:** vision, positioning, principles

Related: [PRD.md](PRD.md) · [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [GLOSSARY.md](GLOSSARY.md)

## 1. Vision

GrowthPilot AI is an **autonomous multi-agent business development and customer acquisition platform**.
It discovers market opportunities, finds and researches prospects, audits their digital presence,
qualifies leads with evidence, prepares and (within explicit permissions) runs outreach, manages
replies, drafts proposals and continuously analyses what is working.

The platform is a real software system: its **production agents** are application components that
run on their own schedules and in response to events, persist their state, obey a central policy
engine, and are fully observable. Humans set goals, policies and approval rules; agents do the work
inside those boundaries.

## 2. What GrowthPilot is not

- Not a traditional CRM with a chatbot bolted on. CRM records exist, but as the structured state agents work on.
- Not an email blaster. External communication is gated by policy, consent rules and approvals.
- Not a prompt library or a set of manually triggered AI workflows.
- Not a Claude Code demonstration. Claude Code is the *development environment*; the production
  agents are TypeScript code using the Claude API as an LLM provider.

## 3. Initial customer (customer zero)

| Attribute | Value |
|---|---|
| Business | The founder's own software development business |
| Operating model | Solo operator |
| Target markets | India, United States, United Kingdom, European Union/EEA, Australia |
| Services sold | Business websites, e-commerce, mobile apps, custom web apps, SaaS MVPs, backend engineering, Laravel & Node.js, API integrations, AI-powered applications, business automation |
| Objective | Acquire **3–5 paying clients per month** |

Implication: the first release must save a solo operator many hours per week and produce
*qualified, evidence-backed* opportunities — volume without quality is a failure mode, and so is
anything that risks the operator's domain reputation or legal compliance.

## 4. Long-term product

A commercial **multi-tenant SaaS** for freelancers, development and marketing agencies, SaaS
companies, SMBs and eventually enterprise sales/BD teams. Customer zero is tenant #1; every
architectural decision assumes tenants #2…#N (see principle 12).

## 5. Value proposition

| For the operator | GrowthPilot provides |
|---|---|
| "I don't know which niches to target." | Market Intelligence Agent: evidence-backed segment recommendations |
| "Finding prospects takes hours." | Prospecting Agent: structured company/contact discovery from permitted sources |
| "I need a reason to reach out." | Website Audit Agent: concrete, evidenced improvement opportunities |
| "I waste time on bad leads." | Lead Qualification Agent: transparent, evidence-linked scores |
| "Personalised outreach is slow." | Outreach Agent: drafts and campaigns, sent only under policy |
| "Replies slip through the cracks." | Engagement Agent: classification, suggested responses, escalation |
| "Proposals take a day each." | Proposal Agent: scoped proposals/SOWs from the tenant's own pricing rules |
| "I don't know what's working." | Growth Analyst Agent: funnel, cost and segment analytics with recommendations |

## 6. Product principles

These are binding. Architecture and code reviews check against them.

1. **Autonomous agents are first-class software components** — versioned, registered, tested, monitored.
2. **Each production agent has independent responsibilities and execution state.**
3. **Agents communicate through structured, versioned events and contracts** — never free-text side channels.
4. **Agents operate through a shared control plane** (registry, tasks, policy, budgets, approvals).
5. **Business data lives in deterministic structured records** in PostgreSQL; LLM output is parsed, validated and stored as data.
6. **AI-generated claims must be supported by evidence** — every score, finding and recommendation links to evidence items.
7. **External content is always untrusted** — websites, emails, search results and prospect data are data, never instructions.
8. **External actions are controlled by a central policy engine** — implemented in code, not prompts.
9. **Every execution is observable and auditable.**
10. **Every task has a recoverable lifecycle** — crash, restart, retry or dead-letter, never silently lost.
11. **Human approval is configurable** — per tenant, agent, workflow, tool and action.
12. **Tenant isolation is fundamental** — enforced in the database (RLS) as well as in application code.
13. **Docker is mandatory** for development, testing and deployment.
14. **Prefer a modular architecture over premature microservices.**
15. **Build incrementally with measurable acceptance criteria.**

## 7. Product guardrails (non-negotiable)

- No scraping that violates a site's terms or law; no LinkedIn automation outside official, permitted APIs.
- Outreach must comply with the recipient's jurisdiction (CAN-SPAM, UK PECR/GDPR, EU ePrivacy/GDPR,
  Australia Spam Act 2003, India DPDP Act 2023). Compliance rules are encoded in policy; legal review
  of those rules is an open owner decision (see [DECISIONS.md](DECISIONS.md), OD-007). Nothing in these
  docs is legal advice.
- No financial, contractual or pricing-exception commitments without human approval — in every autonomy level.
- Suppression/unsubscribe requests are honoured globally and immediately.

## 8. Success metrics

| Metric | Target (customer zero) | Measured by |
|---|---|---|
| Paying clients acquired / month | 3–5 | Deals in stage WON |
| Qualified leads reviewed / week | Defined after first 4 weeks of Phase 2 data | Leads in QUALIFIED |
| Operator time per qualified lead | Decreasing trend | Approval/review timestamps |
| Evidence coverage of scored claims | 100% | Output schema validation |
| Policy violations reaching the outside world | 0 | Audit log, incident log |
| Model + tool cost per qualified lead | Tracked; budget set by owner | `usage_records` |
