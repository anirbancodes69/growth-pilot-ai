// Shared by the services of this package.
import type { TenantTransaction } from '@growthpilot/db';
import { ValidationError } from '@growthpilot/shared';
import { sql } from 'drizzle-orm';

/** The signed-in person making a change. */
export interface PipelineActor {
  readonly userId: string;
  readonly ip?: string;
}

/**
 * Serialises changes to one tenant's pipeline records, so that "find it or create
 * it" cannot create twice. Held until the transaction ends.
 */
export async function lockPipeline(tx: TenantTransaction, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pipeline:${tenantId}`}))`);
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export function normalizeDomain(domain: string): string {
  const lower = domain.trim().toLowerCase();
  const bare = lower.replace(/^www\./, '');
  return bare.includes('.') ? bare : lower;
}

/** Cursors are opaque to clients: the sort key of the last item of a page. */
export const encodeCursor = (...key: string[]): string =>
  Buffer.from(JSON.stringify(key)).toString('base64url');

/** What one part of a cursor must look like. */
export interface Form {
  test(part: string): boolean;
}

/** Returns the key if every part has the expected form; otherwise refuses the cursor. */
export function decodeCursor(cursor: string, forms: readonly Form[]): string[] {
  let key: unknown;
  try {
    key = JSON.parse(Buffer.from(cursor, 'base64url').toString());
  } catch {
    key = undefined;
  }
  if (
    Array.isArray(key) &&
    key.length === forms.length &&
    key.every((part, index) => typeof part === 'string' && forms[index]?.test(part))
  ) {
    return key as string[];
  }
  throw new ValidationError('Request validation failed', {
    details: { errors: [{ path: 'cursor', message: 'Invalid cursor' }] },
  });
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A moment as this package writes it, which the database is certain to accept. */
export const TIMESTAMP: Form = {
  test: (part) => {
    const time = Date.parse(part);
    return time >= 0 && new Date(time).toISOString() === part;
  },
};

/** Splits one more row than asked for into the page and the cursor for the next. */
export function paginate<TRow>(
  rows: readonly TRow[],
  limit: number,
  keyOf: (row: TRow) => string[],
): { page: TRow[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    page,
    nextCursor: rows.length > page.length && last ? encodeCursor(...keyOf(last)) : null,
  };
}
