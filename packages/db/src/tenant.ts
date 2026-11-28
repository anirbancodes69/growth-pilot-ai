import { ValidationError } from '@growthpilot/shared';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

export type TenantTransaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `work` in a transaction scoped to one tenant. Row-level security then
 * limits every statement to that tenant's rows. The setting is transaction-local,
 * so it cannot leak to the next user of a pooled connection.
 *
 * `tenantId` must come from the authenticated session or the task record, never
 * from request bodies or model output.
 */
export async function withTenant<T>(
  db: NodePgDatabase,
  tenantId: string,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  if (!UUID.test(tenantId)) {
    throw new ValidationError('Tenant ID must be a UUID');
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return work(tx);
  });
}
