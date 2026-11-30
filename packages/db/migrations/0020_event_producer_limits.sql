-- A subscription may start a new chain of tasks only from an event no task caused
-- (ADR-0022). Everything a worker publishes is caused by a task, so the database
-- holds it to that, and to never publishing in a person's name (as for audit
-- entries, migration 0008). A mailbox integration that runs as a worker will have
-- to change this deliberately.
CREATE POLICY events_worker_caused_by_tasks ON public.events
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND causation_id IS NOT NULL
    AND source ->> 'kind' IN ('agent', 'system')
  );
