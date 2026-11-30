import type { CampaignResponse, CreateCampaignRequest, PageQuery } from '@growthpilot/contracts';
import { requestHash, withIdempotency } from '@growthpilot/control-plane';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import { NotFoundError, uuidv7, type Clock } from '@growthpilot/shared';
import { desc, eq, lt } from 'drizzle-orm';

import { decodeCursor, paginate, UUID, type PipelineActor } from './records.js';

const { campaigns } = schema;

const toResponse = (row: typeof campaigns.$inferSelect): CampaignResponse => ({
  id: row.id,
  name: row.name,
  objective: row.objective,
  createdAt: row.createdAt.toISOString(),
});

async function find(tx: TenantTransaction, campaignId: string) {
  const [row] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!row) throw new NotFoundError('Campaign not found');
  return row;
}

/** Refuses a campaign this tenant does not have. */
export async function requireCampaign(tx: TenantTransaction, campaignId: string): Promise<void> {
  await find(tx, campaignId);
}

export async function createCampaign(
  database: Database,
  tenantId: string,
  request: CreateCampaignRequest,
  idempotencyKey: string,
  actor: PipelineActor,
  clock: Clock,
): Promise<CampaignResponse> {
  const { response } = await withTenant(database.db, tenantId, (tx) =>
    withIdempotency(
      tx,
      {
        tenantId,
        key: idempotencyKey,
        hash: requestHash('POST /campaigns', request),
        now: clock(),
      },
      async () => {
        const id = uuidv7();
        await tx.insert(campaigns).values({
          id,
          tenantId,
          name: request.name,
          objective: request.objective ?? null,
          createdBy: actor.userId,
        });
        await recordAudit(tx, {
          tenantId,
          actorKind: 'user',
          actorId: actor.userId,
          action: 'campaign.created',
          targetRef: { type: 'campaign', id },
          ip: actor.ip ?? null,
        });
        return toResponse(await find(tx, id));
      },
    ),
  );
  return response;
}

export function getCampaign(
  database: Database,
  tenantId: string,
  campaignId: string,
): Promise<CampaignResponse> {
  return withTenant(database.db, tenantId, async (tx) => toResponse(await find(tx, campaignId)));
}

/** Newest first. */
export function listCampaigns(
  database: Database,
  tenantId: string,
  { limit, cursor }: PageQuery,
): Promise<{ data: CampaignResponse[]; nextCursor: string | null }> {
  const [after] = cursor === undefined ? [] : decodeCursor(cursor, [UUID]);
  return withTenant(database.db, tenantId, async (tx) => {
    const rows = await tx
      .select()
      .from(campaigns)
      .where(after ? lt(campaigns.id, after) : undefined)
      .orderBy(desc(campaigns.id))
      .limit(limit + 1);
    const { page, nextCursor } = paginate(rows, limit, (row) => [row.id]);
    return { data: page.map(toResponse), nextCursor };
  });
}
