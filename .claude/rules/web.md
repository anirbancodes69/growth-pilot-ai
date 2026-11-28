---
paths:
  - "apps/web/**"
---

# Web UI rules (Next.js + Tailwind)

- App Router, TypeScript strict, Tailwind for styling; server components by default, client components only where interactivity requires.
- Talk to the backend only via the REST API (typed client generated/derived from `packages/contracts`); no direct DB access from `apps/web`.
- Never render external content (emails, page excerpts, model output) as raw HTML; use the strict sanitiser and show link destinations.
- Approval screens show the exact action payload, agent + version, evidence, policy reason and cost before the approve button.
- Evidence must be one click away from every finding, score component and personalisation claim.
- Accessible by default (labels, focus states, keyboard navigation); Playwright tests for every primary journey.
