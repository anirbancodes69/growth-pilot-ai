---
name: security-review-checklist
description: Security review of GrowthPilot AI changes touching auth, tenancy, the policy engine, tools, integrations, credentials, external content, web fetching, email or containers. Use for any security-relevant change; complements the built-in /security-review.
---

# Security review checklist (GrowthPilot development skill)

Development aid only — not a production agent. Authoritative: `docs/SECURITY.md` (threat model §13, acceptance criteria §14), `docs/AUTONOMY_POLICY.md`, `docs/CONTAINER_SECURITY.md`.

## Procedure
1. Identify trust boundaries crossed by the change (browser→api, api→db, runtime→Claude/providers, runtime→web-inspector→internet, inbound email).
2. Walk STRIDE for each boundary touched; note new threats.
3. Check:
   - **Tenant isolation:** RLS enabled+forced, policy USING + WITH CHECK, composite FKs, no session-level `SET`, no unscoped queries, 404 for foreign resources, isolation test covers new tables.
   - **AuthN/AuthZ:** permission metadata on routes, role matrix respected, CSRF on state changes, session handling, rate limits.
   - **Policy:** all side effects through Tool Gateway; action classes correct; hard rules cannot be relaxed; decisions persisted; approvals bound to payload hash.
   - **Prompt injection:** external content wrapped as untrusted data and sanitised; model output cannot select tenant/recipient/permissions; least-privilege tool sets; output validated.
   - **SSRF:** arbitrary URLs only via web-inspector; IP validation + pinning + redirect re-checks; no backend network access.
   - **Secrets/PII:** no secrets in code, images, logs, prompts, events, errors; redaction configured; credentials encrypted and only decrypted in the integration layer; data minimised.
   - **Containers:** non-root, cap_drop ALL, no-new-privileges, no privileged/docker.sock, pinned images.
   - **Dependencies:** new packages justified, maintained, licence acceptable; lockfile diff reviewed.
4. Run available automated checks (tests for isolation/policy/SSRF, gitleaks if configured) and report actual results.

## Output
Findings with severity (critical/high/medium/low), exploit scenario, affected `file:line`, fix, and whether a security acceptance criterion (SEC-AC-x) or test must be added. Explicitly list what was not reviewed.
