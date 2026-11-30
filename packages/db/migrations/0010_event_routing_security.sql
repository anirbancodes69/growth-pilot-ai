-- Custom SQL migration file, put your code below! ---- Event routing (GP-1.17): follow-up tasks are created by the worker role, and
-- the scheduler finds unpublished events across tenants (ADR-0020).

GRANT INSERT ON public.tasks TO growthpilot_worker;
--> statement-breakpoint
-- A worker may only add unstarted follow-ups of existing tasks, never in a
-- person's name.
CREATE POLICY tasks_worker_follow_ups_only ON public.tasks
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND parent_task_id IS NOT NULL
    AND created_by_kind <> 'user'
    AND status = 'PENDING'
    AND attempt_count = 0
    AND output IS NULL
    AND lease_owner IS NULL
  );
--> statement-breakpoint

-- The system role: no default privileges, identifiers and timestamps only.
GRANT USAGE ON SCHEMA public, app TO growthpilot_system;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, occurred_at, published_at) ON public.events TO growthpilot_system;
--> statement-breakpoint
CREATE POLICY system_discovery ON public.events
  FOR SELECT TO growthpilot_system USING (true);
