-- Row-level security for the identity tables (ADR-0007, ADR-0018).
-- users and sessions are global (not tenant-owned) and are accessed only by the
-- authentication module.

-- The signed-in user of the current transaction, set by withUser(). NULL when unset.
CREATE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

CALL app.apply_tenant_isolation('public.memberships');
--> statement-breakpoint
CALL app.apply_tenant_isolation('public.idempotency_keys');
--> statement-breakpoint
-- A signed-in user may read (never write) their own memberships across tenants.
CREATE POLICY memberships_own_read ON public.memberships
  FOR SELECT USING (user_id = app.current_user_id());
--> statement-breakpoint

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The tenant table is isolated by its own primary key.
CREATE POLICY tenant_isolation ON public.tenants
  USING (id = app.current_tenant_id())
  WITH CHECK (id = app.current_tenant_id());
--> statement-breakpoint
-- A signed-in user may read the tenants they belong to.
CREATE POLICY tenants_member_read ON public.tenants
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = tenants.id AND m.user_id = app.current_user_id()
    )
  );
--> statement-breakpoint

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.audit_logs
  FOR SELECT USING (tenant_id = app.current_tenant_id());
--> statement-breakpoint
-- Platform events (tenant_id NULL) can be written but not read by applications.
CREATE POLICY audit_logs_append ON public.audit_logs
  FOR INSERT WITH CHECK (tenant_id IS NULL OR tenant_id = app.current_tenant_id());
--> statement-breakpoint
-- Append-only for applications.
REVOKE UPDATE, DELETE ON public.audit_logs FROM growthpilot_app;
