import { Inject, Injectable } from '@nestjs/common';
import { roleHasPermission, type Permission } from '@growthpilot/contracts';
import { schema, withUser, type Database } from '@growthpilot/db';
import { ForbiddenError } from '@growthpilot/shared';
import { and, eq } from 'drizzle-orm';

import type { TenantContext } from '../http/request.js';
import { DATABASE } from '../tokens.js';

const { memberships, tenants } = schema;

/** One message for every refusal, so callers cannot probe which tenants exist. */
const REFUSED = 'You do not have access to this tenant';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Decides whether a signed-in user may act on a tenant (checked on every request). */
@Injectable()
export class TenantAccessService {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async authorise(
    userId: string,
    tenantId: string | null,
    permission: Permission,
  ): Promise<TenantContext> {
    if (!tenantId || !UUID.test(tenantId)) throw new ForbiddenError(REFUSED);

    const [membership] = await withUser(this.database.db, userId, (tx) =>
      tx
        .select({ role: memberships.role, status: tenants.status })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId))),
    );
    if (membership?.status !== 'ACTIVE') throw new ForbiddenError(REFUSED);
    if (!roleHasPermission(membership.role, permission)) {
      throw new ForbiddenError('Your role does not allow this action');
    }
    return { tenantId: tenantId.toLowerCase(), role: membership.role };
  }
}
