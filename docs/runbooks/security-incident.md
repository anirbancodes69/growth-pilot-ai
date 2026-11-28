# Runbook: Suspected security incident or secret leak

**Last reviewed:** 2026-11-28 · Background: [../SECURITY.md](../SECURITY.md)

## Severity guide
- **SEV1:** confirmed cross-tenant data exposure, leaked production secret, unauthorised external messages sent.
- **SEV2:** suspected exposure, prompt injection that produced an unauthorised *attempt* blocked by policy at scale, credential stuffing on login.
- **SEV3:** vulnerability without evidence of exploitation.

## Immediate actions (SEV1/2)
1. **Contain:** set `EXTERNAL_COMMUNICATION_ENABLED=false` and restart agent-runtime; pause affected agents/tenants; revoke sessions if accounts are involved.
2. **Rotate** any possibly exposed secret: Claude/provider API keys (provider console), DB/Redis passwords, session secret (invalidates sessions), OAuth tokens (revoke at provider + delete from `integration_credentials`), encryption keys (re-wrap data keys).
3. **Secret committed to Git:** rotate first (history rewriting does not un-leak it). Removing it from history is a separate, owner-approved action — never force-push without explicit approval.
4. **Preserve evidence:** export relevant `audit_logs`, `policy_decisions`, `tool_calls`, logs and traces before retention jobs run (disable retention job temporarily).

## Investigation
Timeline from audit logs and traces; scope (tenants, records, recipients); root cause; whether policy engine behaved as designed.

## Recovery & follow-up
Fix + regression test (security acceptance criteria updated if needed); notify affected parties as legally required (data-protection obligations differ by jurisdiction — owner/legal decision); post-incident review recorded in PROJECT_STATUS.
