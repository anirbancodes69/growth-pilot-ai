import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateTenantRequest,
  TenantResponse,
  UpdateTenantRequest,
} from '@growthpilot/contracts';
import { recordAudit, schema, withTenant, type Database } from '@growthpilot/db';
import { ConflictError, NotFoundError, uuidv7 } from '@growthpilot/shared';
import { eq } from 'drizzle-orm';

import type { ClientInfo } from '../auth/auth.service.js';
import { isUniqueViolation } from '../database-errors.js';
import type { TenantContext } from '../http/request.js';
import { DATABASE } from '../tokens.js';
import { slugify } from './slug.js';

const { tenants, memberships } = schema;

type TenantRow = typeof tenants.$inferSelect;

const toResponse = (row: TenantRow, role: TenantContext['role']): TenantResponse => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  status: row.status,
  defaultAutonomyLevel: row.defaultAutonomyLevel,
  monthlyBudgetMicros: row.monthlyBudgetMicros?.toString() ?? null,
  role,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const randomSuffix = () => randomBytes(3).toString('hex');

@Injectable()
export class TenantsService {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** Creates a tenant with the caller as its owner. */
  async create(
    userId: string,
    input: CreateTenantRequest,
    client: ClientInfo,
  ): Promise<TenantResponse> {
    const derived = slugify(input.name);
    const first = input.slug ?? (derived.length >= 2 ? derived : `tenant-${randomSuffix()}`);
    try {
      return await this.insert(userId, input.name, first, client);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      if (input.slug) throw new ConflictError('That slug is already taken');
      // A derived slug collided: add a random suffix.
      return this.insert(userId, input.name, `${first}-${randomSuffix()}`, client);
    }
  }

  private insert(
    userId: string,
    name: string,
    slug: string,
    client: ClientInfo,
  ): Promise<TenantResponse> {
    const tenantId = uuidv7();
    return withTenant(this.database.db, tenantId, async (tx) => {
      const [row] = await tx.insert(tenants).values({ id: tenantId, name, slug }).returning();
      await tx.insert(memberships).values({ id: uuidv7(), tenantId, userId, role: 'OWNER' });
      await recordAudit(tx, {
        tenantId,
        actorKind: 'user',
        actorId: userId,
        action: 'tenant.created',
        targetRef: { type: 'tenant', id: tenantId },
        ip: client.ip,
      });
      if (!row) throw new NotFoundError('Tenant was not created');
      return toResponse(row, 'OWNER');
    });
  }

  current(context: TenantContext): Promise<TenantResponse> {
    return withTenant(this.database.db, context.tenantId, async (tx) => {
      const [row] = await tx.select().from(tenants).where(eq(tenants.id, context.tenantId));
      if (!row) throw new NotFoundError('Tenant not found');
      return toResponse(row, context.role);
    });
  }

  update(
    context: TenantContext,
    userId: string,
    input: UpdateTenantRequest,
    client: ClientInfo,
  ): Promise<TenantResponse> {
    const { name, defaultAutonomyLevel, monthlyBudgetMicros } = input;
    return withTenant(this.database.db, context.tenantId, async (tx) => {
      const [row] = await tx
        .update(tenants)
        .set({
          ...(name === undefined ? {} : { name }),
          ...(defaultAutonomyLevel === undefined ? {} : { defaultAutonomyLevel }),
          ...(monthlyBudgetMicros === undefined
            ? {}
            : {
                monthlyBudgetMicros:
                  monthlyBudgetMicros === null ? null : BigInt(monthlyBudgetMicros),
              }),
        })
        .where(eq(tenants.id, context.tenantId))
        .returning();
      if (!row) throw new NotFoundError('Tenant not found');
      await recordAudit(tx, {
        tenantId: context.tenantId,
        actorKind: 'user',
        actorId: userId,
        action: 'tenant.updated',
        targetRef: { type: 'tenant', id: context.tenantId },
        metadata: { changes: input },
        ip: client.ip,
      });
      return toResponse(row, context.role);
    });
  }
}
