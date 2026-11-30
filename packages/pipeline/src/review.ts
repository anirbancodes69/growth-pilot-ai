// A person's review of evidence claims (GP-2.21). Only this sets a claim's
// verification; the worker role has no privilege to.
import type { ClaimResponse, PageQuery } from '@growthpilot/contracts';
import { recordAudit, schema, withTenant, type Database } from '@growthpilot/db';
import { NotFoundError, type Clock } from '@growthpilot/shared';
import { and, asc, eq, gt } from 'drizzle-orm';

import { decodeCursor, lockPipeline, paginate, UUID, type PipelineActor } from './records.js';

const { conversations, evidenceClaims } = schema;

export type ReviewDecision = 'HUMAN_CONFIRMED' | 'HUMAN_REJECTED';

const toResponse = (row: typeof evidenceClaims.$inferSelect): ClaimResponse => ({
  id: row.id,
  conversationId: row.conversationId,
  messageId: row.messageId,
  type: row.type,
  quote: row.quote,
  quoteStart: row.quoteStart,
  quoteEnd: row.quoteEnd,
  directness: row.directness,
  confidencePercent: row.confidencePercent,
  explanation: row.explanation,
  verification: row.verification,
  verifiedAt: row.verifiedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

/** The claims of one conversation, in the order they were recorded. */
export function listClaims(
  database: Database,
  tenantId: string,
  conversationId: string,
  { limit, cursor }: PageQuery,
): Promise<{ data: ClaimResponse[]; nextCursor: string | null }> {
  const [after] = cursor === undefined ? [] : decodeCursor(cursor, [UUID]);
  return withTenant(database.db, tenantId, async (tx) => {
    const [conversation] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    if (!conversation) throw new NotFoundError('Conversation not found');
    const rows = await tx
      .select()
      .from(evidenceClaims)
      .where(
        and(
          eq(evidenceClaims.conversationId, conversationId),
          after ? gt(evidenceClaims.id, after) : undefined,
        ),
      )
      .orderBy(asc(evidenceClaims.id))
      .limit(limit + 1);
    const { page, nextCursor } = paginate(rows, limit, (row) => [row.id]);
    return { data: page.map(toResponse), nextCursor };
  });
}

/**
 * Confirms or rejects a claim. A decision may be changed; every change is in the
 * audit log, and repeating the standing decision changes nothing. Rejecting an
 * opt-out claim does not lift a suppression: those are only ever added.
 */
export function reviewClaim(
  database: Database,
  tenantId: string,
  claimId: string,
  decision: ReviewDecision,
  actor: PipelineActor,
  clock: Clock,
): Promise<ClaimResponse> {
  return withTenant(database.db, tenantId, async (tx) => {
    // Held so that two decisions cannot both record the same starting point.
    await lockPipeline(tx, tenantId);
    const [claim] = await tx.select().from(evidenceClaims).where(eq(evidenceClaims.id, claimId));
    if (!claim) throw new NotFoundError('Claim not found');
    if (claim.verification === decision) return toResponse(claim);
    const [updated] = await tx
      .update(evidenceClaims)
      .set({ verification: decision, verifiedBy: actor.userId, verifiedAt: new Date(clock()) })
      .where(eq(evidenceClaims.id, claimId))
      .returning();
    if (!updated) throw new NotFoundError('Claim not found');
    await recordAudit(tx, {
      tenantId,
      actorKind: 'user',
      actorId: actor.userId,
      action: 'evidence.reviewed',
      targetRef: { type: 'evidence_claim', id: claimId },
      metadata: { from: claim.verification, to: decision, messageId: claim.messageId },
      ip: actor.ip ?? null,
    });
    return toResponse(updated);
  });
}
