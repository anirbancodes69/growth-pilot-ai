-- Review finding SR-10: INSERT privilege alone let the worker role create an
-- approval that was already APPROVED. A restrictive policy (combined with AND)
-- limits workers to creating unanswered requests.
CREATE POLICY approvals_worker_requests_only ON public.approvals
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    tenant_id = app.current_tenant_id()
    AND status = 'PENDING'
    AND resolved_at IS NULL
    AND resolved_by IS NULL
    AND decision_reason IS NULL
  );
--> statement-breakpoint

-- Review finding SR-11: workers must not be able to record something as done by
-- a person.
CREATE POLICY audit_logs_worker_not_as_user ON public.audit_logs
  AS RESTRICTIVE FOR INSERT TO growthpilot_worker
  WITH CHECK (
    actor_kind <> 'user'
    AND (tenant_id IS NULL OR tenant_id = app.current_tenant_id())
  );
