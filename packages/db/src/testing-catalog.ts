// Test support: which tables exist and how they are scoped.
import type pg from 'pg';

/**
 * Tables that are not owned by a tenant. Adding to this list removes a table from
 * every isolation check, so each entry needs a reason in docs/DATABASE_DESIGN.md.
 */
export const GLOBAL_TABLES: readonly string[] = [
  // Accounts and sign-ins span tenants; auth module only.
  'users',
  'sessions',
  // The platform's agent registry is the same for every tenant.
  'agents',
  'agent_versions',
];

/**
 * What the system role may do across tenants, per table (ADR-0020). Every entry
 * is a deliberate hole in tenant isolation.
 */
export const SYSTEM_ACCESS: Readonly<Record<string, readonly string[]>> = {
  agent_executions: ['SELECT'],
  approvals: ['SELECT'],
  event_consumptions: ['SELECT'],
  events: ['SELECT'],
  // Purging only: the policies admit rows past their retention period.
  execution_steps: ['SELECT', 'DELETE'],
  idempotency_keys: ['SELECT', 'DELETE'],
  schedules: ['SELECT'],
  tasks: ['SELECT'],
};

/** Tenant tables whose tenant_id may be NULL (platform-level records). */
export const NULLABLE_TENANT_TABLES: readonly string[] = ['audit_logs'];

export interface TenantTable {
  readonly name: string;
  /** Column holding the owning tenant. */
  readonly column: 'tenant_id' | 'id';
}

export async function tenantTables(client: pg.Client): Promise<TenantTable[]> {
  const result = await client.query<{ name: string }>(
    `select c.table_name as name from information_schema.columns c
       join pg_tables t on t.schemaname = c.table_schema and t.tablename = c.table_name
      where c.table_schema = 'public' and c.column_name = 'tenant_id'
      order by 1`,
  );
  return [
    { name: 'tenants', column: 'id' },
    ...result.rows
      // sessions.active_tenant_id is not a tenant_id column, so it never appears here.
      .map((row): TenantTable => ({ name: row.name, column: 'tenant_id' })),
  ];
}
