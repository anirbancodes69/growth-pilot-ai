// Test support (not part of production builds): one row in every tenant table.
//
// The isolation suite fails for any tenant table without a row here, so a new
// table cannot be added without being tested for cross-tenant access.
import { uuidv7 } from '@growthpilot/shared';
import type pg from 'pg';

export interface SeededTenant {
  readonly tenantId: string;
  readonly userId: string;
}

/** Inserts rows with an administrative connection (which bypasses row-level security). */
export async function seedTenant(admin: pg.Client): Promise<SeededTenant> {
  const tenantId = uuidv7();
  const userId = uuidv7();
  const insert = (text: string, values: unknown[]) => admin.query(text, values);

  await insert('insert into users (id, email, password_hash) values ($1, $2, $3)', [
    userId,
    `${userId}@example.test`,
    'not-a-real-hash',
  ]);
  await insert('insert into tenants (id, name, slug) values ($1, $2, $3)', [
    tenantId,
    'Fixture',
    tenantId,
  ]);
  await insert(
    "insert into memberships (id, tenant_id, user_id, role) values ($1, $2, $3, 'OWNER')",
    [uuidv7(), tenantId, userId],
  );
  await insert(
    "insert into audit_logs (id, tenant_id, actor_kind, actor_id, action) values ($1, $2, 'user', $3, 'fixture.created')",
    [uuidv7(), tenantId, userId],
  );
  await insert(
    `insert into idempotency_keys (tenant_id, key, request_hash, expires_at)
     values ($1, 'fixture', 'hash', now() + interval '1 day')`,
    [tenantId],
  );

  return { tenantId, userId };
}
