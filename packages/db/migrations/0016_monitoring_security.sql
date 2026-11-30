-- Alerts (GP-1.21): the system role finds agents with recent failures, and the
-- worker role may pause one. Only a person, through the API, can resume it.

GRANT SELECT (status, finished_at) ON public.agent_executions TO growthpilot_system;
--> statement-breakpoint
GRANT INSERT ON public.tenant_agent_configs TO growthpilot_worker;
--> statement-breakpoint
GRANT UPDATE (paused_at, paused_reason, updated_at)
  ON public.tenant_agent_configs TO growthpilot_worker;
--> statement-breakpoint
-- A row a worker adds changes nothing but the pause.
CREATE POLICY tenant_agent_configs_worker_pause_only ON public.tenant_agent_configs
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND paused_at IS NOT NULL
    AND resumed_at IS NULL
    AND enabled
    AND autonomy_level IS NULL
    AND pinned_version IS NULL
    AND daily_budget_micros IS NULL
    AND tool_overrides = '{}'::jsonb
  );
--> statement-breakpoint
CREATE POLICY tenant_agent_configs_worker_never_resume ON public.tenant_agent_configs
  AS RESTRICTIVE FOR UPDATE TO growthpilot_worker
  USING (true)
  WITH CHECK (paused_at IS NOT NULL);
