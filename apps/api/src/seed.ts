// Local development data only. Excluded from production builds.
import { recordAudit, schema, withTenant, withUser, type Database } from '@growthpilot/db';
import { uuidv7 } from '@growthpilot/shared';
import { eq } from 'drizzle-orm';

import { hashPassword } from './auth/password.js';

const { users, tenants, memberships } = schema;

export interface SeedOptions {
  readonly email: string;
  readonly password: string;
  readonly tenantName: string;
}

export interface SeedResult {
  readonly createdUser: boolean;
  readonly createdTenant: boolean;
}

/** Ensures a development user who owns a tenant. Idempotent; never changes existing data. */
export async function seedDevelopment(
  database: Database,
  { email, password, tenantName }: SeedOptions,
): Promise<SeedResult> {
  const [existing] = await database.db.select().from(users).where(eq(users.email, email));
  const userId = existing?.id ?? uuidv7();
  if (!existing) {
    await database.db
      .insert(users)
      .values({ id: userId, email, passwordHash: await hashPassword(password) });
  }

  const owned = await withUser(database.db, userId, (tx) =>
    tx.select().from(memberships).where(eq(memberships.userId, userId)),
  );
  if (owned.length > 0) return { createdUser: !existing, createdTenant: false };

  const tenantId = uuidv7();
  await withTenant(database.db, tenantId, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, name: tenantName, slug: `dev-${tenantId}` });
    await tx.insert(memberships).values({ id: uuidv7(), tenantId, userId, role: 'OWNER' });
    await recordAudit(tx, {
      tenantId,
      actorKind: 'system',
      action: 'tenant.seeded',
      targetRef: { type: 'tenant', id: tenantId },
    });
  });
  return { createdUser: !existing, createdTenant: true };
}
