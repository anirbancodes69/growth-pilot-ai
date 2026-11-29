import { createHash } from 'node:crypto';

import { schema, type TenantTransaction } from '@growthpilot/db';
import { IdempotencyMismatchError, InternalError } from '@growthpilot/shared';
import { and, eq } from 'drizzle-orm';

import { canonicalJson } from './registry.js';

const { idempotencyKeys } = schema;
const KEPT_MS = 24 * 60 * 60 * 1_000;

export const requestHash = (route: string, body: unknown): string =>
  createHash('sha256').update(canonicalJson({ route, body })).digest('hex');

export interface IdempotentRequest {
  readonly tenantId: string;
  readonly key: string;
  readonly hash: string;
  readonly now: number;
}

/**
 * Runs `create` once per key (docs/API_DESIGN.md §1). The key, the work and the
 * stored response commit together, so a failure leaves nothing behind and a
 * concurrent duplicate waits, then receives the first response.
 */
export async function withIdempotency<T>(
  tx: TenantTransaction,
  { tenantId, key, hash, now }: IdempotentRequest,
  create: () => Promise<T>,
): Promise<{ response: T; replayed: boolean }> {
  const match = and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const claimed = await tx
      .insert(idempotencyKeys)
      .values({ tenantId, key, requestHash: hash, expiresAt: new Date(now + KEPT_MS) })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    if (claimed.length > 0) {
      const response = await create();
      await tx.update(idempotencyKeys).set({ response, statusCode: 201 }).where(match);
      return { response, replayed: false };
    }
    const [existing] = await tx.select().from(idempotencyKeys).where(match).for('update');
    if (!existing) continue;
    if (existing.expiresAt.getTime() <= now) {
      await tx.delete(idempotencyKeys).where(match);
      continue;
    }
    if (existing.requestHash !== hash) {
      throw new IdempotencyMismatchError('This idempotency key was used for a different request');
    }
    return { response: existing.response as T, replayed: true };
  }
  throw new InternalError('Could not claim the idempotency key');
}
