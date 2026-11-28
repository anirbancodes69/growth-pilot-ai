import { uuidv7 } from '@growthpilot/shared';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { auditLogs } from './schema/index.js';
import type { TenantTransaction } from './tenant.js';

export type AuditEntry = Omit<typeof auditLogs.$inferInsert, 'id' | 'occurredAt'> & {
  readonly occurredAt?: Date;
};

/**
 * Appends an audit record (docs/SECURITY.md §12). Pass the transaction of the
 * change being audited so both commit together. Entries with a `tenantId` must
 * be written inside that tenant's transaction. Never include secrets.
 */
export async function recordAudit(
  executor: NodePgDatabase | TenantTransaction,
  entry: AuditEntry,
): Promise<void> {
  // No RETURNING: platform entries can be written but not read back.
  await executor.insert(auditLogs).values({ id: uuidv7(), ...entry });
}
