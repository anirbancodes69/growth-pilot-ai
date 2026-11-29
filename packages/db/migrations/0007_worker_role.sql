-- Least privilege for the processes that run agents (SECURITY.md SR-01).
-- growthpilot_worker is used by agent-runtime and scheduler. It has NO default
-- privileges: every future table must be granted to it explicitly.

GRANT USAGE ON SCHEMA public, app, drizzle TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO growthpilot_worker;
--> statement-breakpoint

-- No access at all to users, sessions, memberships or idempotency_keys.
GRANT SELECT ON public.tenants, public.tenant_agent_configs TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.agents TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.agent_versions, public.execution_steps,
  public.policy_decisions, public.usage_records, public.audit_logs TO growthpilot_worker;
--> statement-breakpoint
-- Approvals: a worker may ask, but can never answer.
GRANT SELECT, INSERT ON public.approvals TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, UPDATE (status, spent_micros, updated_at)
  ON public.workflow_runs TO growthpilot_worker;
--> statement-breakpoint
-- Workers progress tasks; they cannot change what a task was asked to do.
GRANT SELECT, UPDATE (status, output, agent_version_id, attempt_count, max_attempts,
  next_attempt_at, lease_owner, lease_expires_at, last_error, cancel_requested_at, updated_at)
  ON public.tasks TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, finished_at, input_tokens, output_tokens,
  cache_read_tokens, cost_micros, error, trace_id)
  ON public.agent_executions TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, output, cost_micros, latency_ms, updated_at)
  ON public.tool_calls TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (published_at) ON public.events TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.event_consumptions TO growthpilot_worker;
--> statement-breakpoint
GRANT SELECT, UPDATE ON public.schedules TO growthpilot_worker;
--> statement-breakpoint

-- These read policies are for signed-in users. Restricting them to the API and
-- analytics roles also means reading tenants no longer needs memberships access.
ALTER POLICY memberships_own_read ON public.memberships
  TO growthpilot_app, growthpilot_readonly;
--> statement-breakpoint
ALTER POLICY tenants_member_read ON public.tenants
  TO growthpilot_app, growthpilot_readonly;
