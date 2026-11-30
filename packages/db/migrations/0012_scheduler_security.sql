-- Custom SQL migration file, put your code below! ---- Scheduler (GP-1.18): discovery and purging for the system role (ADR-0020), and
-- what the worker role needs to expire approvals and run schedules.

GRANT SELECT (id, tenant_id, agent_key, status, attempt_count, next_attempt_at,
  lease_expires_at, dispatched_at, created_at, updated_at)
  ON public.tasks TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_discovery ON public.tasks
  FOR SELECT TO growthpilot_system USING (true);
--> statement-breakpoint
GRANT SELECT (id, tenant_id, status, expires_at) ON public.approvals TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_discovery ON public.approvals
  FOR SELECT TO growthpilot_system USING (true);
--> statement-breakpoint
GRANT SELECT (id, tenant_id, enabled, next_run_at) ON public.schedules TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_discovery ON public.schedules
  FOR SELECT TO growthpilot_system USING (true);
--> statement-breakpoint
GRANT SELECT (tenant_id, event_id, consumer) ON public.event_consumptions TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_discovery ON public.event_consumptions
  FOR SELECT TO growthpilot_system USING (true);
--> statement-breakpoint

-- Purging. Each policy admits only rows past their retention period, so the role
-- can neither read nor remove anything current.
GRANT SELECT (tenant_id, key, expires_at), DELETE ON public.idempotency_keys
  TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_expired_read ON public.idempotency_keys
  FOR SELECT TO growthpilot_system USING (expires_at < now());
--> statement-breakpoint
CREATE POLICY system_expired_purge ON public.idempotency_keys
  FOR DELETE TO growthpilot_system USING (expires_at < now());
--> statement-breakpoint
GRANT SELECT (id, tenant_id, task_id) ON public.agent_executions TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_discovery ON public.agent_executions
  FOR SELECT TO growthpilot_system USING (true);
--> statement-breakpoint
-- 30 days is the floor; the configured retention may only be longer.
GRANT SELECT (id, tenant_id, execution_id, created_at), DELETE ON public.execution_steps
  TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_expired_read ON public.execution_steps
  FOR SELECT TO growthpilot_system USING (created_at < now() - interval '30 days');
--> statement-breakpoint
CREATE POLICY system_expired_purge ON public.execution_steps
  FOR DELETE TO growthpilot_system USING (created_at < now() - interval '30 days');
--> statement-breakpoint
-- Sessions have no tenant, and so no row-level security; a function owned by the
-- schema owner is the narrowest way to remove only dead ones.
CREATE FUNCTION app.purge_dead_sessions() RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH gone AS (
    DELETE FROM public.sessions
     WHERE expires_at < pg_catalog.now() - interval '7 days'
        OR idle_expires_at < pg_catalog.now() - interval '7 days'
        OR revoked_at < pg_catalog.now() - interval '7 days'
    RETURNING 1
  )
  SELECT pg_catalog.count(*) FROM gone
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.purge_dead_sessions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.purge_dead_sessions() TO growthpilot_system;
--> statement-breakpoint

GRANT UPDATE (dispatched_at) ON public.tasks TO growthpilot_worker;
--> statement-breakpoint
-- A worker may expire an approval whose time has passed, and nothing else: it
-- still cannot approve or reject one.
GRANT UPDATE (status, resolved_at) ON public.approvals TO growthpilot_worker;
--> statement-breakpoint
CREATE POLICY approvals_worker_expiry_only ON public.approvals
  AS RESTRICTIVE FOR UPDATE TO growthpilot_worker
  USING (status = 'PENDING' AND expires_at <= now())
  WITH CHECK (status = 'EXPIRED' AND resolved_by IS NULL AND decision_reason IS NULL);
--> statement-breakpoint
-- SR-15: a worker may move a schedule on, not change what it runs.
REVOKE UPDATE ON public.schedules FROM growthpilot_worker;
--> statement-breakpoint
GRANT UPDATE (enabled, next_run_at, last_run_at, updated_at)
  ON public.schedules TO growthpilot_worker;
--> statement-breakpoint
-- Schedules start new work: root tasks, and unspent workflow runs, in no
-- person's name.
GRANT INSERT ON public.workflow_runs TO growthpilot_worker;
--> statement-breakpoint
CREATE POLICY workflow_runs_worker_new_only ON public.workflow_runs
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND status = 'PENDING'
    AND spent_micros = 0
    AND created_by IS NULL
  );
--> statement-breakpoint
DROP POLICY tasks_worker_follow_ups_only ON public.tasks;
--> statement-breakpoint
CREATE POLICY tasks_worker_new_work_only ON public.tasks
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND (parent_task_id IS NOT NULL OR created_by_kind = 'system')
    AND created_by_kind <> 'user'
    AND status = 'PENDING'
    AND attempt_count = 0
    AND output IS NULL
    AND lease_owner IS NULL
  );
