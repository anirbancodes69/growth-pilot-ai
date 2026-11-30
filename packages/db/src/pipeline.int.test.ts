// What the database itself guarantees about pipeline records (GP-2.17), whatever
// the application does. Tenant isolation is covered for every table by
// isolation.int.test.ts.
import { testStackEnv } from '@growthpilot/testing';
import { uuidv7 } from '@growthpilot/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from './testing.js';
import { seedTenant, type SeededTenant } from './testing-fixtures.js';

const DENIED = '42501';
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const CHECK = '23514';

const TABLES = [
  'campaigns',
  'companies',
  'contacts',
  'leads',
  'campaign_leads',
  'conversations',
  'messages',
  'suppression_list',
  'evidence_claims',
];

describe('pipeline records', () => {
  let database: TestDatabase;
  let admin: pg.Client;
  let app: pg.Client;
  let worker: pg.Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    database = await createTestDatabase(testStackEnv().TEST_DATABASE_ADMIN_URL);
    admin = new pg.Client({ connectionString: database.adminUrl });
    app = new pg.Client({ connectionString: database.appUrl });
    worker = new pg.Client({ connectionString: database.workerUrl });
    await Promise.all([admin.connect(), app.connect(), worker.connect()]);
    tenant = await seedTenant(admin);
  });

  afterAll(async () => {
    await Promise.all([admin.end(), app.end(), worker.end()]);
    await database.drop();
  });

  /** Runs a statement for the tenant and rolls it back; returns its error code. */
  const attempt = async (client: pg.Client, statement: string, values: unknown[] = []) => {
    await client.query('begin');
    try {
      await client.query("select set_config('app.tenant_id', $1, true)", [tenant.tenantId]);
      await client.query(statement, values);
      return 'accepted';
    } catch (error) {
      return (error as { code?: string }).code;
    } finally {
      await client.query('rollback');
    }
  };

  /** A second company with a contact and a lead, outside the fixture campaign. */
  const otherCompany = async () => {
    const ids = { companyId: uuidv7(), contactId: uuidv7(), leadId: uuidv7() };
    await admin.query(
      "insert into companies (id, tenant_id, name, source) values ($1, $2, 'Other', '{}')",
      [ids.companyId, tenant.tenantId],
    );
    await admin.query(
      `insert into contacts (id, tenant_id, company_id, full_name, provenance)
       values ($1, $2, $3, 'Other Person', '{}')`,
      [ids.contactId, tenant.tenantId, ids.companyId],
    );
    await admin.query('insert into leads (id, tenant_id, company_id) values ($1, $2, $3)', [
      ids.leadId,
      tenant.tenantId,
      ids.companyId,
    ]);
    return ids;
  };

  const conversation = (
    ids: { leadId: string; companyId: string; contactId: string },
    campaignId: string | null,
  ) =>
    attempt(
      app,
      `insert into conversations (id, tenant_id, lead_id, company_id, contact_id, campaign_id,
         channel, external_thread_id)
       values (gen_random_uuid(), $1, $2, $3, $4, $5, 'CALL', gen_random_uuid()::text)`,
      [tenant.tenantId, ids.leadId, ids.companyId, ids.contactId, campaignId],
    );

  it('keeps a conversation’s contact, company and prospect consistent', async () => {
    const other = await otherCompany();
    expect(await conversation(other, null)).toBe('accepted');
    expect(await conversation({ ...other, contactId: tenant.contactId }, null)).toBe(FOREIGN_KEY);
    expect(await conversation({ ...other, leadId: tenant.leadId }, null)).toBe(FOREIGN_KEY);
  });

  it('accepts a campaign only for a prospect enrolled in it', async () => {
    expect(await conversation(await otherCompany(), tenant.campaignId)).toBe(FOREIGN_KEY);
    expect(await conversation(tenant, tenant.campaignId)).toBe('accepted');
  });

  const message = (values: {
    externalId?: string;
    channel?: string;
    direction?: string;
    body?: string;
    rule?: string | null;
  }) =>
    attempt(
      app,
      `insert into messages (id, tenant_id, conversation_id, channel, direction, external_id, body,
         occurred_at, opt_out_rule)
       values (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now(), $7)`,
      [
        tenant.tenantId,
        tenant.conversationId,
        values.channel ?? 'EMAIL',
        values.direction ?? 'INBOUND',
        values.externalId ?? uuidv7(),
        values.body ?? 'Hello',
        values.rule ?? null,
      ],
    );

  it('stores each source message once, on its conversation’s channel', async () => {
    expect(await message({})).toBe('accepted');
    expect(await message({ externalId: 'fixture-message' })).toBe(UNIQUE);
    expect(await message({ channel: 'CHAT' })).toBe(FOREIGN_KEY);
  });

  it.each([
    ['an empty body', { body: '' }],
    ['an oversized body', { body: 'x'.repeat(20_001) }],
    ['an opt-out on our own message', { direction: 'OUTBOUND', rule: 'stop' }],
  ])('refuses %s', async (_label, values) => {
    expect(await message(values)).toBe(CHECK);
  });

  const claim = (start: number, end: number, quote: string, extra = '') =>
    attempt(
      admin,
      `insert into evidence_claims (id, tenant_id, conversation_id, message_id, type, quote,
         quote_start, quote_end, directness, confidence_percent, explanation, execution_id
         ${extra ? ', verification' : ''})
       values (gen_random_uuid(), $1, $2, $3, 'OBJECTION', $4, $5, $6, 'STATED', 10, 'x', $7
         ${extra})`,
      [
        tenant.tenantId,
        tenant.conversationId,
        tenant.messageId,
        quote,
        start,
        end,
        tenant.executionId,
      ],
    );

  it('requires a claim’s offsets to span its quote, counted in characters', async () => {
    expect(await claim(0, 3, 'abc')).toBe('accepted');
    // One character, although JavaScript counts two units.
    expect(await claim(0, 1, '😀')).toBe('accepted');
    expect(await claim(0, 2, '😀')).toBe(CHECK);
    expect(await claim(2, 2, '')).toBe(CHECK);
    expect(await claim(-1, 2, 'abc')).toBe(CHECK);
  });

  it('does not accept a claim as verified without the time it was verified', async () => {
    expect(await claim(0, 3, 'abc', ", 'HUMAN_CONFIRMED'")).toBe(CHECK);
  });

  it.each([
    "update messages set body = 'rewritten'",
    'delete from messages',
    "update suppression_list set value = 'someone@else.test'",
    'delete from suppression_list',
    'delete from conversations',
    'delete from contacts',
    "update evidence_claims set quote = 'xyz'",
    "update evidence_claims set type = 'COMMITMENT'",
    'delete from evidence_claims',
    `insert into evidence_claims (id, tenant_id, conversation_id, message_id, type, quote,
       quote_start, quote_end, directness, confidence_percent, explanation, execution_id)
     select gen_random_uuid(), tenant_id, conversation_id, message_id, 'OBJECTION', quote,
       quote_start, quote_end, directness, confidence_percent, explanation, execution_id
       from evidence_claims`,
  ])('does not let the application role: %s', async (statement) => {
    expect(await attempt(app, statement)).toBe(DENIED);
  });

  it('lets the application record a person’s decision on a claim, and nothing else', async () => {
    expect(
      await attempt(
        app,
        "update evidence_claims set verification = 'HUMAN_CONFIRMED', verified_at = now()",
      ),
    ).toBe('accepted');
  });

  it.each(['campaigns', 'companies', 'leads', 'campaign_leads'])(
    'gives the worker role no access to %s',
    async (table) => {
      expect(await attempt(worker, `select * from ${table}`)).toBe(DENIED);
    },
  );

  it.each(['conversations', 'messages', 'evidence_claims', 'suppression_list'])(
    'lets the worker role read %s for evidence extraction',
    async (table) => {
      expect(await attempt(worker, `select * from ${table}`)).toBe('accepted');
    },
  );

  it('shows the worker role no more of a contact than suppression needs', async () => {
    expect(await attempt(worker, 'select id, email from contacts')).toBe('accepted');
    for (const column of ['full_name', 'role_title', 'provenance', '*']) {
      expect(await attempt(worker, `select ${column} from contacts`), column).toBe(DENIED);
    }
  });

  const workerClaim = (verification: string, verifiedAt: string, verifiedBy: string | null) =>
    attempt(
      worker,
      `insert into evidence_claims (id, tenant_id, conversation_id, message_id, type, quote,
         quote_start, quote_end, directness, confidence_percent, explanation, execution_id,
         verification, verified_at, verified_by)
       values (gen_random_uuid(), $1, $2, $3, 'OBJECTION', 'abc', 0, 3, 'STATED', 10, 'x', $4,
         $5, ${verifiedAt}, $6)`,
      [
        tenant.tenantId,
        tenant.conversationId,
        tenant.messageId,
        tenant.executionId,
        verification,
        verifiedBy,
      ],
    );

  it('lets a worker add a claim, and never a verified one', async () => {
    expect(await workerClaim('UNVERIFIED', 'null', null)).toBe('accepted');
    expect(await workerClaim('HUMAN_CONFIRMED', 'now()', null)).toBe(DENIED);
    expect(await workerClaim('HUMAN_REJECTED', 'now()', tenant.userId)).toBe(DENIED);
    expect(await workerClaim('UNVERIFIED', 'null', tenant.userId)).toBe(DENIED);
  });

  const workerSuppression = (reason: string, message: string | null, createdBy: string | null) =>
    attempt(
      worker,
      `insert into suppression_list (tenant_id, kind, value, reason, source_message_id, created_by)
       values ($1, 'EMAIL', 'someone@example.test', $2, $3, $4)`,
      [tenant.tenantId, reason, message, createdBy],
    );

  it('lets a worker suppress only for an opt-out traced to its message', async () => {
    expect(await workerSuppression('OPT_OUT', tenant.messageId, null)).toBe('accepted');
    expect(await workerSuppression('MANUAL', tenant.messageId, null)).toBe(DENIED);
    expect(await workerSuppression('OPT_OUT', null, null)).toBe(DENIED);
    expect(await workerSuppression('OPT_OUT', tenant.messageId, tenant.userId)).toBe(DENIED);
  });

  it.each([
    "update messages set body = 'rewritten'",
    'delete from messages',
    "update conversations set channel = 'CHAT'",
    'delete from suppression_list',
    "update suppression_list set value = 'x'",
    "update evidence_claims set verification = 'HUMAN_CONFIRMED', verified_at = now()",
    'delete from evidence_claims',
    'insert into messages (id, tenant_id) values (gen_random_uuid(), gen_random_uuid())',
    "update contacts set email = 'x'",
  ])('does not let the worker role: %s', async (statement) => {
    expect(await attempt(worker, statement)).toBe(DENIED);
  });

  const announce = (source: object, causationId: string | null) =>
    attempt(
      worker,
      `insert into events (id, tenant_id, event_type, schema_version, source, correlation_id,
         causation_id, entity_refs, payload, occurred_at)
       values (gen_random_uuid(), $1, 'ANY', 1, $2, gen_random_uuid(), $3, '[]', '{}', now())`,
      [tenant.tenantId, JSON.stringify(source), causationId],
    );

  it('lets a worker publish only what a task caused, and never as a person', async () => {
    expect(await announce({ kind: 'system' }, tenant.taskId)).toBe('accepted');
    expect(await announce({ kind: 'system' }, null)).toBe(DENIED);
    expect(await announce({ kind: 'user' }, tenant.taskId)).toBe(DENIED);
    expect(await announce({ kind: 'integration' }, tenant.taskId)).toBe(DENIED);
  });

  it('removes every pipeline record with its tenant', async () => {
    const doomed = await seedTenant(admin);
    await admin.query('delete from tenants where id = $1', [doomed.tenantId]);
    for (const table of TABLES) {
      const left = await admin.query(`select 1 from ${table} where tenant_id = $1`, [
        doomed.tenantId,
      ]);
      expect(left.rowCount, table).toBe(0);
    }
  });
});
