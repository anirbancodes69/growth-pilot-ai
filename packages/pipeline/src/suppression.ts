// Who must not be contacted (GP-2.19). Entries are only ever added: undoing one
// would override a refusal, which needs an approval path that does not exist.
import type {
  CreateSuppressionRequest,
  CreateSuppressionResponse,
  PageQuery,
  SuppressionKind,
  SuppressionReason,
  SuppressionResponse,
} from '@growthpilot/contracts';
import type { EventDraft } from '@growthpilot/agent-sdk';
import { appendEvent } from '@growthpilot/control-plane';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import { NotFoundError } from '@growthpilot/shared';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';

import {
  decodeCursor,
  lockPipeline,
  normalizeDomain,
  normalizeEmail,
  paginate,
  TIMESTAMP,
  type PipelineActor,
} from './records.js';

const { suppressionList, contacts } = schema;

export const OPT_OUT_ACTOR = 'opt_out_detector';

interface Entry {
  readonly kind: SuppressionKind;
  readonly value: string;
}

/** A contact as far as suppression is concerned. */
export interface Reachable {
  readonly id: string;
  readonly email: string | null;
  readonly companyDomain: string | null;
}

/** A domain and every domain above it: suppressing `example.com` covers `mail.example.com`. */
function domainAndParents(domain: string): string[] {
  const labels = domain.split('.');
  return labels.slice(0, -1).map((_label, index) => labels.slice(index).join('.'));
}

/** Every entry that would forbid contacting this contact. */
export function entriesFor({ id, email, companyDomain }: Reachable): Entry[] {
  const address = email === null ? null : normalizeEmail(email);
  const domains = new Set(
    [address?.split('@')[1], companyDomain?.toLowerCase()].flatMap((domain) =>
      domain ? domainAndParents(domain) : [],
    ),
  );
  return [
    { kind: 'CONTACT', value: id },
    ...(address === null ? [] : [{ kind: 'EMAIL', value: address } as const]),
    ...[...domains].map((value) => ({ kind: 'DOMAIN', value }) as const),
  ];
}

const keyOf = ({ kind, value }: Entry) => `${kind}:${value.toLowerCase()}`;

/** The IDs of the contacts that must not be contacted. */
export async function suppressedContacts(
  tx: TenantTransaction,
  candidates: readonly Reachable[],
): Promise<Set<string>> {
  if (candidates.length === 0) return new Set();
  const wanted = candidates.map((candidate) => ({
    id: candidate.id,
    entries: entriesFor(candidate),
  }));
  const all = wanted.flatMap((candidate) => candidate.entries);
  const filters = (['CONTACT', 'EMAIL', 'DOMAIN'] as const).flatMap((kind) => {
    const values = all.filter((entry) => entry.kind === kind).map((entry) => entry.value);
    return values.length === 0
      ? []
      : [and(eq(suppressionList.kind, kind), inArray(suppressionList.value, values))];
  });
  const rows = await tx
    .select({ kind: suppressionList.kind, value: suppressionList.value })
    .from(suppressionList)
    .where(or(...filters));
  const found = new Set(rows.map(keyOf));
  return new Set(
    wanted
      .filter((candidate) => candidate.entries.some((entry) => found.has(keyOf(entry))))
      .map((candidate) => candidate.id),
  );
}

/** True when the entry is new. */
async function insertEntry(
  tx: TenantTransaction,
  row: typeof suppressionList.$inferInsert,
): Promise<boolean> {
  const added = await tx
    .insert(suppressionList)
    .values(row)
    .onConflictDoNothing()
    .returning({ kind: suppressionList.kind });
  return added.length > 0;
}

/** What announces that a contact was suppressed. */
export function suppressedEvent(
  contactId: string,
  reason: SuppressionReason,
  sourceMessageId: string | null,
): EventDraft {
  return {
    eventType: 'CONTACT_SUPPRESSED',
    schemaVersion: 1,
    entityRefs: [
      { type: 'contact', id: contactId },
      ...(sourceMessageId ? [{ type: 'message' as const, id: sourceMessageId }] : []),
    ],
    payload: { contactId, reason, sourceMessageId },
  };
}

export interface OptOut {
  readonly tenantId: string;
  readonly contact: { readonly id: string; readonly email: string | null };
  readonly messageId: string;
  /** What recognised it: the rules, or the agent that read the reply. */
  readonly recognisedBy: { readonly kind: 'system' | 'agent'; readonly id: string };
}

/**
 * Suppresses the sender of a message that asked not to be contacted, inside the
 * caller's transaction: the contact, and their address wherever else it appears.
 * Returns true when the contact was not suppressed before; the caller must then
 * announce it with `suppressedEvent`.
 */
export async function suppressOptOut(
  tx: TenantTransaction,
  { tenantId, contact, messageId, recognisedBy }: OptOut,
): Promise<boolean> {
  const common = { tenantId, reason: 'OPT_OUT', sourceMessageId: messageId } as const;
  const addedContact = await insertEntry(tx, { ...common, kind: 'CONTACT', value: contact.id });
  const addedEmail =
    contact.email !== null &&
    (await insertEntry(tx, { ...common, kind: 'EMAIL', value: normalizeEmail(contact.email) }));
  if (addedContact || addedEmail) {
    await recordAudit(tx, {
      tenantId,
      actorKind: recognisedBy.kind,
      actorId: recognisedBy.id,
      action: 'suppression.added',
      // Never the address: audit records outlive the people they mention.
      targetRef: { type: 'contact', id: contact.id },
      metadata: { reason: 'OPT_OUT', messageId },
    });
  }
  return addedContact;
}

const toResponse = (row: typeof suppressionList.$inferSelect): SuppressionResponse => ({
  kind: row.kind,
  value: row.value,
  reason: row.reason,
  sourceMessageId: row.sourceMessageId,
  createdAt: row.createdAt.toISOString(),
});

const normalized = ({ kind, value }: CreateSuppressionRequest): string =>
  kind === 'EMAIL'
    ? normalizeEmail(value)
    : kind === 'DOMAIN'
      ? normalizeDomain(value)
      : value.toLowerCase();

/** A person adds an entry. Adding one that exists changes nothing. */
export function createSuppression(
  database: Database,
  tenantId: string,
  request: CreateSuppressionRequest,
  actor: PipelineActor,
): Promise<CreateSuppressionResponse> {
  const { kind } = request;
  const value = normalized(request);
  return withTenant(database.db, tenantId, async (tx) => {
    await lockPipeline(tx, tenantId);
    if (kind === 'CONTACT') {
      const [contact] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(eq(contacts.id, value));
      if (!contact) throw new NotFoundError('Contact not found');
    }
    const created = await insertEntry(tx, {
      tenantId,
      kind,
      value,
      reason: 'MANUAL',
      createdBy: actor.userId,
    });
    const [row] = await tx
      .select()
      .from(suppressionList)
      .where(and(eq(suppressionList.kind, kind), eq(suppressionList.value, value)));
    if (!row) throw new NotFoundError('Suppression not found');
    if (created) {
      await recordAudit(tx, {
        tenantId,
        actorKind: 'user',
        actorId: actor.userId,
        action: 'suppression.added',
        targetRef: { type: 'suppression', kind, ...(kind === 'CONTACT' ? { id: value } : {}) },
        metadata: { reason: 'MANUAL' },
        ip: actor.ip ?? null,
      });
      if (kind === 'CONTACT') {
        await appendEvent(tx, {
          tenantId,
          producer: {
            source: { kind: 'user', userId: actor.userId },
            emits: ['CONTACT_SUPPRESSED'],
          },
          draft: suppressedEvent(value, 'MANUAL', null),
          correlationId: value,
          causationId: null,
        });
      }
    }
    return { ...toResponse(row), created };
  });
}

/** Newest first. */
export function listSuppressions(
  database: Database,
  tenantId: string,
  { limit, cursor }: PageQuery,
): Promise<{ data: SuppressionResponse[]; nextCursor: string | null }> {
  const after =
    cursor === undefined
      ? undefined
      : decodeCursor(cursor, [TIMESTAMP, /^(?:CONTACT|DOMAIN|EMAIL)$/, /^[^\0]{1,254}$/]);
  // Stored with microseconds, shown with milliseconds: compare at that precision.
  const createdAt = sql`date_trunc('milliseconds', ${suppressionList.createdAt})`;
  return withTenant(database.db, tenantId, async (tx) => {
    const rows = await tx
      .select()
      .from(suppressionList)
      .where(
        after
          ? sql`(${createdAt}, ${suppressionList.kind}, ${suppressionList.value}::text)
                < (${after[0]}::timestamptz, ${after[1]}, ${after[2]})`
          : undefined,
      )
      .orderBy(
        desc(createdAt),
        desc(suppressionList.kind),
        desc(sql`${suppressionList.value}::text`),
      )
      .limit(limit + 1);
    const { page, nextCursor } = paginate(rows, limit, (row) => [
      row.createdAt.toISOString(),
      row.kind,
      row.value,
    ]);
    return { data: page.map(toResponse), nextCursor };
  });
}
