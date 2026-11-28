-- Row-level security and least privilege for the execution tables.

CALL app.apply_tenant_isolation('public.tenant_agent_configs');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.workflow_runs');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.tasks');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.agent_executions');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.execution_steps');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.policy_decisions');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.tool_calls');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.approvals');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.events');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.event_consumptions');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.usage_records');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.schedules');
--> statement-breakpoint

-- Agent versions are immutable; agents are deprecated, never deleted.
REVOKE UPDATE, DELETE ON public.agent_versions FROM growthpilot_app;
--> statement-breakpoint
REVOKE DELETE ON public.agents FROM growthpilot_app;
--> statement-breakpoint

-- History is never rewritten by applications. Rows still disappear with their
-- tenant, because cascading deletes run with the table owner's rights.
REVOKE UPDATE, DELETE ON public.policy_decisions, public.usage_records FROM growthpilot_app;
--> statement-breakpoint
REVOKE UPDATE ON public.execution_steps FROM growthpilot_app;
--> statement-breakpoint
-- Task history is cancelled or discarded, not deleted (docs/runbooks/).
REVOKE DELETE ON public.workflow_runs, public.tasks, public.agent_executions,
  public.tool_calls, public.approvals FROM growthpilot_app;
--> statement-breakpoint
-- Events are immutable facts; the relay only marks them published.
REVOKE UPDATE, DELETE ON public.events FROM growthpilot_app;
--> statement-breakpoint
GRANT UPDATE (published_at) ON public.events TO growthpilot_app;
