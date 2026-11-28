-- Tenant isolation building blocks and least-privilege grants (ADR-0007,
-- docs/DATABASE_DESIGN.md §2). Runs as growthpilot_owner; the roles are created
-- beforehand by the bootstrap step (src/bootstrap.ts).

-- The tenant of the current transaction, set by withTenant(). NULL when unset or
-- empty, so every policy fails closed (no rows visible, no writes accepted).
CREATE FUNCTION app.current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

-- RLS template. Every migration that creates a tenant-owned table must call:
--   CALL app.apply_tenant_isolation('public.<table>');
CREATE PROCEDURE app.apply_tenant_isolation(target regclass)
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = target AND attname = 'tenant_id' AND NOT attisdropped
      AND atttypid = 'uuid'::regtype AND attnotnull
  ) THEN
    RAISE EXCEPTION 'table % needs a "tenant_id uuid NOT NULL" column', target;
  END IF;
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  -- FORCE applies the policy to the table owner as well.
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s '
    'USING (tenant_id = app.current_tenant_id()) '
    'WITH CHECK (tenant_id = app.current_tenant_id())',
    target
  );
END
$$;
--> statement-breakpoint
REVOKE ALL ON PROCEDURE app.apply_tenant_isolation(regclass) FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO growthpilot_app, growthpilot_readonly;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO growthpilot_app, growthpilot_readonly;
--> statement-breakpoint

-- Tables the owner creates later get data access only: never DDL, never TRUNCATE.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO growthpilot_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO growthpilot_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO growthpilot_readonly;
--> statement-breakpoint

-- Applications read (never write) the migration journal for readiness checks.
GRANT USAGE ON SCHEMA drizzle TO growthpilot_app, growthpilot_readonly;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO growthpilot_app, growthpilot_readonly;
