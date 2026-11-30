// Prospects a person imports (GP-2.18). A contact is recognised again by email
// address and a company by domain; existing records are never changed.
import type {
  ImportProspectRequest,
  ImportProspectResponse,
  ListProspectsQuery,
  ProspectResponse,
} from '@growthpilot/contracts';
import { requestHash, withIdempotency } from '@growthpilot/control-plane';
import {
  recordAudit,
  schema,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@growthpilot/db';
import { ConflictError, NotFoundError, uuidv7, type Clock } from '@growthpilot/shared';
import { and, asc, desc, eq, exists, inArray, lt, sql } from 'drizzle-orm';

import { requireCampaign } from './campaigns.js';
import {
  decodeCursor,
  lockPipeline,
  normalizeDomain,
  normalizeEmail,
  paginate,
  UUID,
  type PipelineActor,
} from './records.js';
import { suppressedContacts } from './suppression.js';

const { companies, contacts, leads, campaignLeads } = schema;

type LeadRow = typeof leads.$inferSelect;

/** The prospects of these leads, in the same order, with one query for each table. */
async function describe(
  tx: TenantTransaction,
  rows: readonly LeadRow[],
): Promise<ProspectResponse[]> {
  if (rows.length === 0) return [];
  const companyIds = rows.map((row) => row.companyId);
  const companyRows = await tx.select().from(companies).where(inArray(companies.id, companyIds));
  const contactRows = await tx
    .select()
    .from(contacts)
    .where(inArray(contacts.companyId, companyIds))
    .orderBy(asc(contacts.id));
  const enrolled = await tx
    .select()
    .from(campaignLeads)
    .where(
      inArray(
        campaignLeads.leadId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(campaignLeads.campaignId));
  const domains = new Map(companyRows.map((company) => [company.id, company.domain]));
  const suppressed = await suppressedContacts(
    tx,
    contactRows.map((contact) => ({
      id: contact.id,
      email: contact.email,
      companyDomain: domains.get(contact.companyId) ?? null,
    })),
  );

  return rows.map((lead) => {
    const company = companyRows.find((candidate) => candidate.id === lead.companyId);
    if (!company) throw new NotFoundError('Company not found');
    return {
      id: lead.id,
      stage: lead.stage,
      company: {
        id: company.id,
        name: company.name,
        domain: company.domain,
        countryCode: company.countryCode,
      },
      contacts: contactRows
        .filter((contact) => contact.companyId === company.id)
        .map((contact) => ({
          id: contact.id,
          fullName: contact.fullName,
          roleTitle: contact.roleTitle,
          email: contact.email,
          suppressed: suppressed.has(contact.id),
        })),
      campaignIds: enrolled.filter((row) => row.leadId === lead.id).map((row) => row.campaignId),
      createdAt: lead.createdAt.toISOString(),
    };
  });
}

async function find(tx: TenantTransaction, prospectId: string): Promise<ProspectResponse> {
  const rows = await tx.select().from(leads).where(eq(leads.id, prospectId));
  const [prospect] = await describe(tx, rows);
  if (!prospect) throw new NotFoundError('Prospect not found');
  return prospect;
}

/** Enrols a prospect in a campaign; doing it again changes nothing. */
export async function enrol(
  tx: TenantTransaction,
  tenantId: string,
  campaignId: string,
  leadId: string,
): Promise<void> {
  await tx.insert(campaignLeads).values({ tenantId, campaignId, leadId }).onConflictDoNothing();
}

interface Origin {
  readonly kind: 'user_import';
  readonly userId: string;
  readonly importedAt: string;
}

/** The contact with this address, or a new one in the company the request names. */
async function findOrCreateContact(
  tx: TenantTransaction,
  tenantId: string,
  { company, contact }: ImportProspectRequest,
  origin: Origin,
): Promise<{ contactId: string; companyId: string; createdContact: boolean }> {
  const email = contact.email === undefined ? null : normalizeEmail(contact.email);
  const domain = company.domain === undefined ? null : normalizeDomain(company.domain);
  const [byDomain] =
    domain === null ? [] : await tx.select().from(companies).where(eq(companies.domain, domain));

  if (email !== null) {
    const [known] = await tx.select().from(contacts).where(eq(contacts.email, email));
    if (known) {
      const [theirs] = await tx.select().from(companies).where(eq(companies.id, known.companyId));
      const elsewhere =
        domain !== null && (byDomain ? byDomain.id !== known.companyId : theirs?.domain !== null);
      if (elsewhere) {
        throw new ConflictError('A contact with this email address belongs to another company');
      }
      return { contactId: known.id, companyId: known.companyId, createdContact: false };
    }
  }

  const companyId = byDomain?.id ?? uuidv7();
  if (!byDomain) {
    await tx.insert(companies).values({
      id: companyId,
      tenantId,
      name: company.name,
      domain,
      countryCode: company.countryCode ?? null,
      source: { ...origin },
    });
  }
  const contactId = uuidv7();
  await tx.insert(contacts).values({
    id: contactId,
    tenantId,
    companyId,
    fullName: contact.fullName,
    roleTitle: contact.roleTitle ?? null,
    email,
    provenance: { ...origin },
  });
  return { contactId, companyId, createdContact: true };
}

export async function importProspect(
  database: Database,
  tenantId: string,
  request: ImportProspectRequest,
  idempotencyKey: string,
  actor: PipelineActor,
  clock: Clock,
): Promise<ImportProspectResponse> {
  const { response } = await withTenant(database.db, tenantId, (tx) =>
    withIdempotency(
      tx,
      {
        tenantId,
        key: idempotencyKey,
        hash: requestHash('POST /prospects', request),
        now: clock(),
      },
      async () => {
        await lockPipeline(tx, tenantId);
        const { campaignId } = request;
        if (campaignId !== undefined) await requireCampaign(tx, campaignId);
        const { contactId, companyId, createdContact } = await findOrCreateContact(
          tx,
          tenantId,
          request,
          {
            kind: 'user_import',
            userId: actor.userId,
            importedAt: new Date(clock()).toISOString(),
          },
        );
        await tx
          .insert(leads)
          .values({ id: uuidv7(), tenantId, companyId })
          .onConflictDoNothing({ target: [leads.tenantId, leads.companyId] });
        const [lead] = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(eq(leads.companyId, companyId));
        if (!lead) throw new NotFoundError('Prospect not found');
        if (campaignId !== undefined) await enrol(tx, tenantId, campaignId, lead.id);
        await recordAudit(tx, {
          tenantId,
          actorKind: 'user',
          actorId: actor.userId,
          action: 'prospect.imported',
          targetRef: { type: 'lead', id: lead.id },
          metadata: { contactId, createdContact, campaignId: campaignId ?? null },
          ip: actor.ip ?? null,
        });
        return { ...(await find(tx, lead.id)), contactId, created: createdContact };
      },
    ),
  );
  return response;
}

export function getProspect(
  database: Database,
  tenantId: string,
  prospectId: string,
): Promise<ProspectResponse> {
  return withTenant(database.db, tenantId, (tx) => find(tx, prospectId));
}

/** Newest first. */
export function listProspects(
  database: Database,
  tenantId: string,
  { campaignId, limit, cursor }: ListProspectsQuery,
): Promise<{ data: ProspectResponse[]; nextCursor: string | null }> {
  const [after] = cursor === undefined ? [] : decodeCursor(cursor, [UUID]);
  return withTenant(database.db, tenantId, async (tx) => {
    const rows = await tx
      .select()
      .from(leads)
      .where(
        and(
          campaignId
            ? exists(
                tx
                  .select({ one: sql`1` })
                  .from(campaignLeads)
                  .where(
                    and(
                      eq(campaignLeads.leadId, leads.id),
                      eq(campaignLeads.campaignId, campaignId),
                    ),
                  ),
              )
            : undefined,
          after ? lt(leads.id, after) : undefined,
        ),
      )
      .orderBy(desc(leads.id))
      .limit(limit + 1);
    const { page, nextCursor } = paginate(rows, limit, (row) => [row.id]);
    return { data: await describe(tx, page), nextCursor };
  });
}
