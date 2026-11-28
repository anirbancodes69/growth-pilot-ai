import { ValidationError } from '@growthpilot/shared';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

export type TenantTransaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function withSetting<T>(
  db: NodePgDatabase,
  setting: 'app.tenant_id' | 'app.user_id',
  value: string,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  if (!UUID.test(value)) {
    throw new ValidationError(
      `${setting === 'app.tenant_id' ? 'Tenant' : 'User'} ID must be a UUID`,
    );
  }
  return db.transaction(async (tx) => {
    // Third argument true: the setting ends with the transaction.
    await tx.execute(sql`select set_config(${setting}, ${value}, true)`);
    return work(tx);
  });
}

/**
 * Runs `work` in a transaction scoped to one tenant. Row-level security then
 * limits every statement to that tenant's rows. The setting is transaction-local,
 * so it cannot leak to the next user of a pooled connection.
 *
 * `tenantId` must come from the authenticated session or the task record, never
 * from request bodies or model output.
 */
export function withTenant<T>(
  db: NodePgDatabase,
  tenantId: string,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return withSetting(db, 'app.tenant_id', tenantId, work);
}

/**
 * Runs `work` as a signed-in user with no tenant selected. Grants read access to
 * that user's own memberships and tenants only (ADR-0018). `userId` must come
 * from a verified session.
 */
export function withUser<T>(
  db: NodePgDatabase,
  userId: string,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return withSetting(db, 'app.user_id', userId, work);
}
