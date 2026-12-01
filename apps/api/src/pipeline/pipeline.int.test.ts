// The pipeline API (GP-2.18) and opt-outs (GP-2.19) against real PostgreSQL and
// Redis. All data is synthetic.
import { AGENTS, SUBSCRIPTIONS } from '@growthpilot/agents';
import { createTaskQueue, routeEvent, TaskService } from '@growthpilot/control-plane';
import { createDatabase } from '@growthpilot/db';
import { createLogger, systemClock, uuidv7 } from '@growthpilot/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_LIMITS } from '../auth/settings.js';
import { startHarness, type Harness, type Owner, type SignedIn } from '../testing/harness.js';

let harness: Harness;
let owner: Owner;
const logLines: string[] = [];

beforeAll(async () => {
  harness = await startHarness({}, { onLog: (line) => logLines.push(line) });
});

afterAll(async () => {
  await harness.close();
});

// A new tenant for each test: no test depends on another's records.
beforeEach(async () => {
  owner = await harness.newOwner();
});

interface Campaign {
  id: string;
}
interface Contact {
  id: string;
  email: string | null;
  suppressed: boolean;
}
interface Prospect {
  id: string;
  contactId: string;
  created: boolean;
  company: { id: string; domain: string | null; name: string };
  contacts: Contact[];
  campaignIds: string[];
}
interface Conversation {
  id: string;
  created: boolean;
  contact: Contact;
  campaignId: string | null;
}
interface Message {
  id: string;
  created: boolean;
  optOutDetected: boolean;
  externalId: string;
}
interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

const key = () => `test-${uuidv7()}`;
const api = (user: SignedIn = owner, tenantId = owner.tenantId) => harness.as(user, tenantId);

const post = (path: string, body: object, idempotencyKey: string = key()) =>
  api().post(`/api/v1${path}`).set('Idempotency-Key', idempotencyKey).send(body);

const get = async <T>(path: string) => (await api().get(`/api/v1${path}`).expect(200)).body as T;

const rows = async <T extends object>(text: string, values: unknown[] = [owner.tenantId]) =>
  (await harness.admin.query<T>(text, values)).rows;

const count = async (table: string) =>
  (await rows(`select 1 from ${table} where tenant_id = $1`)).length;

const createCampaign = async (name = 'Dental clinics') =>
  (await post('/campaigns', { name }).expect(201)).body as Campaign;

const prospectBody = (
  overrides: { campaignId?: string; company?: object; contact?: object } = {},
) => ({
  ...(overrides.campaignId ? { campaignId: overrides.campaignId } : {}),
  company: { name: 'Bright Smiles', domain: 'bright.example', ...overrides.company },
  contact: { fullName: 'Sam Lee', email: 'sam@bright.example', ...overrides.contact },
});

const importProspect = async (body: object = prospectBody()) =>
  (await post('/prospects', body).expect(201)).body as Prospect;

const thread = (prospect: Prospect, extra: object = {}) => ({
  prospectId: prospect.id,
  contactId: prospect.contactId,
  channel: 'EMAIL',
  externalId: 'thread-1',
  ...extra,
});

const importConversation = async (body: object) =>
  (await post('/conversations', body).expect(201)).body as Conversation;

const aConversation = async () => {
  const prospect = await importProspect();
  return { prospect, conversation: await importConversation(thread(prospect)) };
};

const message = (extra: object = {}) => ({
  externalId: 'message-1',
  direction: 'INBOUND',
  body: 'We copy bookings into a spreadsheet every evening.',
  occurredAt: '2026-03-01T09:00:00.000Z',
  ...extra,
});

const send = async (conversationId: string, body: object) =>
  (await post(`/conversations/${conversationId}/messages`, body).expect(201)).body as Message;

const events = (type: string) =>
  rows<{
    id: string;
    source: unknown;
    causation_id: string | null;
    correlation_id: string;
    payload: unknown;
  }>('select * from events where tenant_id = $1 and event_type = $2 order by id', [
    owner.tenantId,
    type,
  ]);

const suppressions = () =>
  rows<{ kind: string; value: string; reason: string; source_message_id: string | null }>(
    `select kind, value, reason, source_message_id from suppression_list
      where tenant_id = $1 order by kind`,
  );

describe('campaigns', () => {
  it('creates a campaign once for a key, and lists it', async () => {
    const idempotencyKey = key();
    const body = { name: '  Dental clinics ', objective: 'Learn how bookings are handled' };
    const first = await post('/campaigns', body, idempotencyKey).expect(201);
    const again = await post('/campaigns', body, idempotencyKey).expect(201);

    expect(again.body).toEqual(first.body);
    expect(first.body).toMatchObject({ name: 'Dental clinics', objective: body.objective });
    expect(await count('campaigns')).toBe(1);
    expect(await get(`/campaigns/${(first.body as Campaign).id}`)).toEqual(first.body);
    expect(await get<Page<Campaign>>('/campaigns')).toEqual({
      data: [first.body],
      nextCursor: null,
    });
  });

  it('pages from the newest', async () => {
    const ids = [];
    for (const name of ['one', 'two', 'three']) ids.push((await createCampaign(name)).id);
    const first = await get<Page<Campaign>>('/campaigns?limit=2');
    const second = await get<Page<Campaign>>(`/campaigns?limit=2&cursor=${first.nextCursor ?? ''}`);
    expect([...first.data, ...second.data].map((campaign) => campaign.id)).toEqual(ids.reverse());
    expect(second.nextCursor).toBeNull();
    await api().get('/api/v1/campaigns?cursor=nonsense').expect(422);
  });

  it('requires an idempotency key', async () => {
    await api().post('/api/v1/campaigns').send({ name: 'x' }).expect(422);
  });
});

describe('importing prospects', () => {
  it('records the company, contact and prospect, with where they came from', async () => {
    const campaign = await createCampaign();
    const prospect = await importProspect(
      prospectBody({
        campaignId: campaign.id,
        company: { domain: 'WWW.Bright.Example', countryCode: 'GB' },
        contact: { email: 'Sam@Bright.Example', roleTitle: 'Practice manager' },
      }),
    );

    expect(prospect).toMatchObject({
      created: true,
      stage: 'PROSPECT',
      company: { name: 'Bright Smiles', domain: 'bright.example', countryCode: 'GB' },
      contacts: [{ email: 'sam@bright.example', suppressed: false }],
      campaignIds: [campaign.id],
    });
    expect(await rows('select provenance from contacts where tenant_id = $1')).toEqual([
      {
        provenance: {
          kind: 'user_import',
          userId: owner.userId,
          importedAt: expect.any(String) as string,
        },
      },
    ]);
    const audit = await rows(
      "select * from audit_logs where tenant_id = $1 and action = 'prospect.imported'",
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('sam@bright.example');
  });

  it('recognises a contact again and changes nothing but the enrolment', async () => {
    const first = await importProspect();
    const campaign = await createCampaign();
    const again = await importProspect(
      prospectBody({ campaignId: campaign.id, contact: { fullName: 'Renamed' } }),
    );

    expect(again).toMatchObject({ id: first.id, contactId: first.contactId, created: false });
    expect(again.contacts).toMatchObject([{ fullName: 'Sam Lee' }]);
    expect(again.campaignIds).toEqual([campaign.id]);
    expect([await count('companies'), await count('contacts'), await count('leads')]).toEqual([
      1, 1, 1,
    ]);
  });

  it('adds a colleague to the same company and prospect', async () => {
    const first = await importProspect();
    const second = await importProspect(
      prospectBody({ contact: { fullName: 'Kim Roe', email: 'kim@bright.example' } }),
    );
    expect(second).toMatchObject({ id: first.id, created: true });
    expect(second.contacts).toHaveLength(2);
  });

  it('creates one company however many imports name it at once', async () => {
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        importProspect(
          prospectBody({
            contact: { fullName: `P ${String(n)}`, email: `p${String(n)}@x.example` },
          }),
        ),
      ),
    );
    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(await count('companies')).toBe(1);
  });

  it('creates a contact without an email address once for a key', async () => {
    const body = { company: { name: 'No Website Ltd' }, contact: { fullName: 'Ann' } };
    const idempotencyKey = key();
    await post('/prospects', body, idempotencyKey).expect(201);
    await post('/prospects', body, idempotencyKey).expect(201);
    expect(await count('contacts')).toBe(1);
  });

  it('refuses to move a contact to another company', async () => {
    await importProspect();
    const response = await post(
      '/prospects',
      prospectBody({ company: { name: 'Other', domain: 'other.example' } }),
    ).expect(409);
    expect(response.body).toMatchObject({ code: 'CONFLICT' });
    expect(await count('companies')).toBe(1);
  });

  it.each([
    ['an unknown field', prospectBody({ contact: { phone: '1' } }), 422],
    ['a URL as a domain', prospectBody({ company: { domain: 'https://x.example/a' } }), 422],
    ['an invalid address', prospectBody({ contact: { email: 'nope' } }), 422],
    ['a blank name', prospectBody({ contact: { fullName: '   ' } }), 422],
    ['half a surrogate pair', prospectBody({ contact: { fullName: 'a\ud800' } }), 422],
    ['an unknown campaign', prospectBody({ campaignId: uuidv7() }), 404],
  ])('refuses %s and stores nothing', async (_label, body, status) => {
    await post('/prospects', body).expect(status);
    expect(await count('contacts')).toBe(0);
    expect(await count('companies')).toBe(0);
  });

  it('lists prospects by campaign, newest first', async () => {
    const campaign = await createCampaign();
    const enrolled = await importProspect(prospectBody({ campaignId: campaign.id }));
    const other = await importProspect(
      prospectBody({
        company: { name: 'Other', domain: 'other.example' },
        contact: { email: 'o@other.example' },
      }),
    );
    const all = await get<Page<Prospect>>('/prospects');
    expect(all.data.map((prospect) => prospect.id)).toEqual([other.id, enrolled.id]);
    const filtered = await get<Page<Prospect>>(`/prospects?campaignId=${campaign.id}`);
    expect(filtered.data.map((prospect) => prospect.id)).toEqual([enrolled.id]);
  });
});

describe('importing conversations', () => {
  it('stores a thread once and enrols the prospect in its campaign', async () => {
    const campaign = await createCampaign();
    const prospect = await importProspect();
    const body = thread(prospect, { campaignId: campaign.id });
    const first = await importConversation(body);
    const again = await importConversation(body);

    expect(first).toMatchObject({ created: true, campaignId: campaign.id });
    expect(again).toMatchObject({ id: first.id, created: false });
    expect(await count('conversations')).toBe(1);
    await expect(get(`/prospects/${prospect.id}`)).resolves.toMatchObject({
      campaignIds: [campaign.id],
    });
    await expect(get(`/conversations/${first.id}`)).resolves.toMatchObject({
      contact: { email: 'sam@bright.example', suppressed: false },
    });
    const listed = await get<Page<Conversation>>(`/conversations?prospectId=${prospect.id}`);
    expect(listed.data).toHaveLength(1);
  });

  it('refuses the same thread with other participants', async () => {
    const { prospect } = await aConversation();
    const campaign = await createCampaign();
    await post('/conversations', thread(prospect, { campaignId: campaign.id })).expect(409);
  });

  it('refuses a contact of another company, and unknown records', async () => {
    const prospect = await importProspect();
    const other = await importProspect(
      prospectBody({
        company: { name: 'Other', domain: 'other.example' },
        contact: { email: 'o@other.example' },
      }),
    );
    const wrong = await post(
      '/conversations',
      thread(prospect, { contactId: other.contactId }),
    ).expect(422);
    expect(wrong.body).toMatchObject({ errors: [{ path: 'contactId' }] });
    await post('/conversations', thread(prospect, { prospectId: uuidv7() })).expect(404);
    await post('/conversations', thread(prospect, { contactId: uuidv7() })).expect(404);
    await post('/conversations', thread(prospect, { campaignId: uuidv7() })).expect(404);
    expect(await count('conversations')).toBe(0);
  });
});

describe('importing messages', () => {
  it('stores an inbound message and announces it once', async () => {
    const { prospect, conversation } = await aConversation();
    const stored = await send(conversation.id, message());
    expect(stored).toMatchObject({ created: true, optOutDetected: false });

    expect(await events('REPLY_RECEIVED')).toEqual([
      expect.objectContaining({
        source: { kind: 'user', userId: owner.userId },
        causation_id: null,
        correlation_id: stored.id,
        payload: {
          conversationId: conversation.id,
          messageId: stored.id,
          contactId: prospect.contactId,
        },
      }),
    ]);
    expect(await suppressions()).toEqual([]);
  });

  it('processes a message once however often it is sent', async () => {
    const { conversation } = await aConversation();
    const results = await Promise.all([1, 2, 3, 4].map(() => send(conversation.id, message())));
    const again = await send(conversation.id, message());

    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(again).toMatchObject({ created: false });
    expect(new Set([...results, again].map((result) => result.id)).size).toBe(1);
    expect(await count('messages')).toBe(1);
    expect(await events('REPLY_RECEIVED')).toHaveLength(1);
  });

  it.each([
    ['another body', { body: 'Different' }],
    ['another time', { occurredAt: '2026-03-02T09:00:00.000Z' }],
    ['another direction', { direction: 'OUTBOUND' }],
    ['a subject added', { subject: 'Hello' }],
  ])('refuses the same identifier with %s', async (_label, change) => {
    const { conversation } = await aConversation();
    await send(conversation.id, message());
    await post(`/conversations/${conversation.id}/messages`, message(change)).expect(409);
    expect(await count('messages')).toBe(1);
  });

  it('refuses an identifier already used in another conversation', async () => {
    const { prospect, conversation } = await aConversation();
    const second = await importConversation(thread(prospect, { externalId: 'thread-2' }));
    await send(conversation.id, message());
    await post(`/conversations/${second.id}/messages`, message()).expect(409);
  });

  it('announces nothing for a message we sent', async () => {
    const { conversation } = await aConversation();
    await send(
      conversation.id,
      message({ direction: 'OUTBOUND', body: 'Reply "stop" and we will stop emailing you.' }),
    );
    expect(await events('REPLY_RECEIVED')).toEqual([]);
    expect(await suppressions()).toEqual([]);
  });

  it.each([
    ['an empty body', { body: '' }, 'body'],
    ['an oversized body', { body: 'x'.repeat(20_001) }, 'body'],
    ['a future time', { occurredAt: '2999-01-01T00:00:00.000Z' }, 'occurredAt'],
    ['a time before any message', { occurredAt: '0000-01-01T00:00:00.000Z' }, 'occurredAt'],
    ['a NUL character', { body: 'a\u0000b' }, 'body'],
  ])('refuses %s', async (_label, change, path) => {
    const { conversation } = await aConversation();
    const response = await post(
      `/conversations/${conversation.id}/messages`,
      message(change),
    ).expect(422);
    expect(response.body).toMatchObject({ errors: [{ path }] });
    expect(await count('messages')).toBe(0);
  });

  it('lists messages in the order they were sent, a page at a time', async () => {
    const { conversation } = await aConversation();
    // Imported out of order, and two at the same moment.
    for (const [externalId, day] of [
      ['c', '03'],
      ['a', '01'],
      ['b1', '02'],
      ['b2', '02'],
    ]) {
      await send(
        conversation.id,
        message({ externalId, occurredAt: `2026-03-${day ?? ''}T09:00:00.000Z` }),
      );
    }
    const seen: string[] = [];
    let cursor = '';
    do {
      const page: Page<Message> = await get(
        `/conversations/${conversation.id}/messages?limit=3${cursor}`,
      );
      seen.push(...page.data.map((item) => item.externalId));
      cursor = page.nextCursor ? `&cursor=${page.nextCursor}` : '';
    } while (cursor);
    expect(seen).toEqual(['a', 'b1', 'b2', 'c']);
  });

  it('keeps a message out of the logs even when storing it fails', async () => {
    const { conversation } = await aConversation();
    logLines.length = 0;
    // A failing insert carries its parameters, which is what must not be logged.
    await harness.admin.query('revoke insert on messages from growthpilot_app');
    try {
      const response = await post(
        `/conversations/${conversation.id}/messages`,
        message({ body: 'secret-body-marker', subject: 'secret-subject-marker' }),
      ).expect(500);
      expect(response.text).not.toMatch(/secret-/);
    } finally {
      await harness.admin.query('grant insert on messages to growthpilot_app');
    }
    expect(logLines.join('\n')).toContain('permission denied');
    expect(logLines.join('\n')).not.toMatch(/secret-(body|subject)-marker/);
  });

  it('starts one chain of work for each inbound message (ADR-0022)', async () => {
    const worker = createDatabase({ connectionString: harness.testDatabase.workerUrl });
    const queue = createTaskQueue({
      connection: harness.queueConnection,
      prefix: harness.keyPrefix,
      logger: createLogger({ service: 'runtime', env: 'test', version: '0', level: 'silent' }),
    });
    const logger = createLogger({ service: 'runtime', env: 'test', version: '0', level: 'silent' });
    const tasks = new TaskService({
      database: worker,
      queue,
      agents: AGENTS,
      clock: systemClock,
      logger,
    });
    try {
      const { conversation } = await aConversation();
      const first = await send(conversation.id, message());
      const second = await send(conversation.id, message({ externalId: 'message-2' }));
      for (const event of await events('REPLY_RECEIVED')) {
        for (let delivery = 0; delivery < 2; delivery += 1) {
          await routeEvent(
            { database: worker, tasks, subscriptions: SUBSCRIPTIONS, logger },
            { tenantId: owner.tenantId, eventId: event.id },
          );
        }
      }
      expect(
        await rows('select primary_entity_id, depth from tasks where tenant_id = $1 order by id'),
      ).toEqual([
        { primary_entity_id: first.id, depth: 0 },
        { primary_entity_id: second.id, depth: 0 },
      ]);
    } finally {
      await queue.close();
      await worker.close();
    }
  });
});

describe('opt-outs', () => {
  const optOut = (extra: object = {}) => message({ body: 'Please stop emailing me.', ...extra });

  it('suppresses the sender in the transaction that stores the message', async () => {
    const { prospect, conversation } = await aConversation();
    const stored = await send(conversation.id, optOut());

    expect(stored.optOutDetected).toBe(true);
    expect(await suppressions()).toEqual([
      {
        kind: 'CONTACT',
        value: prospect.contactId,
        reason: 'OPT_OUT',
        source_message_id: stored.id,
      },
      {
        kind: 'EMAIL',
        value: 'sam@bright.example',
        reason: 'OPT_OUT',
        source_message_id: stored.id,
      },
    ]);
    await expect(get(`/conversations/${conversation.id}`)).resolves.toMatchObject({
      contact: { suppressed: true },
    });
    await expect(get(`/prospects/${prospect.id}`)).resolves.toMatchObject({
      contacts: [{ suppressed: true }],
    });
    expect(await events('CONTACT_SUPPRESSED')).toEqual([
      expect.objectContaining({
        source: { kind: 'system' },
        payload: { contactId: prospect.contactId, reason: 'OPT_OUT', sourceMessageId: stored.id },
      }),
    ]);
    // The reply is still announced: what else it says remains evidence.
    expect(await events('REPLY_RECEIVED')).toHaveLength(1);
    const audit = await rows(
      "select actor_kind, actor_id, metadata, target_ref from audit_logs where tenant_id = $1 and action = 'suppression.added'",
    );
    expect(audit).toEqual([
      expect.objectContaining({ actor_kind: 'system', actor_id: 'opt_out_detector' }),
    ]);
    expect(JSON.stringify(audit)).not.toContain('sam@');
  });

  it('records one suppression however often the sender asks', async () => {
    const { conversation } = await aConversation();
    await Promise.all([send(conversation.id, optOut()), send(conversation.id, optOut())]);
    await send(conversation.id, optOut({ externalId: 'message-2', body: 'STOP' }));

    expect(await suppressions()).toHaveLength(2);
    expect(await events('CONTACT_SUPPRESSED')).toHaveLength(1);
  });

  it('suppresses a contact who has no email address', async () => {
    const prospect = await importProspect({
      company: { name: 'Phone Only' },
      contact: { fullName: 'Jo' },
    });
    const conversation = await importConversation(thread(prospect, { channel: 'CHAT' }));
    await send(conversation.id, optOut({ body: 'Do not contact me again.' }));

    expect(await suppressions()).toEqual([
      expect.objectContaining({ kind: 'CONTACT', value: prospect.contactId }),
    ]);
  });

  it.each([
    ['a problem that mentions unsubscribing', 'Customers unsubscribe because we email too often.'],
    ['our own footer, quoted back', 'Sure.\n> Reply "unsubscribe" to stop these emails.'],
  ])('suppresses nobody for %s', async (_label, body) => {
    const { conversation } = await aConversation();
    expect((await send(conversation.id, message({ body }))).optOutDetected).toBe(false);
    expect(await suppressions()).toEqual([]);
  });

  it('is recognised again when the prospect is imported afresh', async () => {
    const { conversation } = await aConversation();
    await send(conversation.id, optOut());
    const again = await importProspect();
    expect(again.contacts).toMatchObject([{ suppressed: true }]);
  });
});

describe('suppressions added by a person', () => {
  const add = async (body: object, status = 201) =>
    (await post('/suppressions', body).expect(status)).body as Record<string, unknown>;

  it('adds an address once, however it is written', async () => {
    expect(await add({ kind: 'EMAIL', value: 'Sam@Bright.Example' })).toMatchObject({
      value: 'sam@bright.example',
      reason: 'MANUAL',
      created: true,
    });
    expect(await add({ kind: 'EMAIL', value: 'sam@bright.example' })).toMatchObject({
      created: false,
    });
    const prospect = await importProspect();
    expect(prospect.contacts).toMatchObject([{ suppressed: true }]);
    expect(await events('CONTACT_SUPPRESSED')).toEqual([]);
  });

  it.each([
    ['the address’s domain', 'mail.bright.example', 'sam@mail.bright.example', true],
    ['a domain above the address’s', 'bright.example', 'sam@mail.bright.example', true],
    ['a domain below the address’s', 'mail.bright.example', 'sam@bright.example', false],
    ['a domain that only ends alike', 'right.example', 'sam@bright.example', false],
  ])('applies %s correctly', async (_label, domain, email, suppressed) => {
    await add({ kind: 'DOMAIN', value: domain });
    const prospect = await importProspect(
      prospectBody({ company: { name: 'X', domain: undefined }, contact: { email } }),
    );
    expect(prospect.contacts).toMatchObject([{ suppressed }]);
  });

  it('applies a suppressed company domain to its contacts’ other addresses', async () => {
    await add({ kind: 'DOMAIN', value: 'www.Bright.example' });
    const prospect = await importProspect(
      prospectBody({ contact: { email: 'sam@personal.example' } }),
    );
    expect(prospect.contacts).toMatchObject([{ suppressed: true }]);
  });

  it('adds a contact and announces it', async () => {
    const prospect = await importProspect();
    await add({ kind: 'CONTACT', value: prospect.contactId });
    expect(await events('CONTACT_SUPPRESSED')).toEqual([
      expect.objectContaining({
        source: { kind: 'user', userId: owner.userId },
        payload: { contactId: prospect.contactId, reason: 'MANUAL', sourceMessageId: null },
      }),
    ]);
  });

  it('refuses an unknown contact and a value of the wrong kind', async () => {
    await add({ kind: 'CONTACT', value: uuidv7() }, 404);
    await add({ kind: 'EMAIL', value: 'bright.example' }, 422);
    await add({ kind: 'DOMAIN', value: 'sam@bright.example' }, 422);
    await add({ kind: 'EMAIL', value: 'a@b.example', reason: 'OPT_OUT' }, 422);
    expect(await suppressions()).toEqual([]);
  });

  it('lists every entry once across pages', async () => {
    for (const value of ['a.example', 'b.example', 'c.example']) {
      await add({ kind: 'DOMAIN', value });
    }
    const first = await get<Page<{ value: string }>>('/suppressions?limit=2');
    const second = await get<Page<{ value: string }>>(
      `/suppressions?limit=2&cursor=${first.nextCursor ?? ''}`,
    );
    expect([...first.data, ...second.data].map((entry) => entry.value).sort()).toEqual([
      'a.example',
      'b.example',
      'c.example',
    ]);
    expect(second.nextCursor).toBeNull();
  });
});

interface Claim {
  id: string;
  quote: string;
  verification: string;
  verifiedAt: string | null;
}

/** Claims as an extraction would store them; only an agent can create them. */
const withClaims = async (quotes: string[] = ['spreadsheet']) => {
  const { prospect, conversation } = await aConversation();
  const body = `We copy bookings into a ${quotes.join(' and a ')}.`;
  const stored = await send(conversation.id, message({ body }));
  const executionId = uuidv7();
  const taskId = uuidv7();
  await harness.admin.query(
    `insert into tasks (id, tenant_id, agent_key, input, root_task_id, max_attempts, created_by_kind)
     values ($1, $2, 'engagement', '{}', $1, 3, 'system')`,
    [taskId, owner.tenantId],
  );
  await harness.admin.query(
    `insert into agent_executions (id, tenant_id, task_id, attempt, agent_version_id, model_config)
     select $1, $2, $3, 1, id, '{}' from agent_versions where agent_key = 'engagement' limit 1`,
    [executionId, owner.tenantId, taskId],
  );
  const ids: string[] = [];
  for (const quote of quotes) {
    const id = uuidv7();
    const start = body.indexOf(quote);
    await harness.admin.query(
      `insert into evidence_claims (id, tenant_id, conversation_id, message_id, type, quote,
         quote_start, quote_end, directness, confidence_percent, explanation, execution_id)
       values ($1, $2, $3, $4, 'CURRENT_WORKFLOW', $5, $6, $7, 'STATED', 70, 'Says so.', $8)`,
      [
        id,
        owner.tenantId,
        conversation.id,
        stored.id,
        quote,
        start,
        start + quote.length,
        executionId,
      ],
    );
    ids.push(id);
  }
  return { prospect, conversation, messageId: stored.id, ids };
};

const decide = (claimId: string, decision: 'confirm' | 'reject', user: SignedIn = owner) =>
  api(user).post(`/api/v1/evidence-claims/${claimId}/${decision}`);

const reviews = () =>
  rows<{ actor_kind: string; actor_id: string; metadata: unknown }>(
    `select actor_kind, actor_id, metadata from audit_logs
      where tenant_id = $1 and action = 'evidence.reviewed' order by occurred_at, id`,
  );

describe('reviewing evidence', () => {
  it('lists a conversation’s claims, unverified, a page at a time', async () => {
    const { conversation, ids, messageId } = await withClaims(['bookings', 'spreadsheet', 'diary']);
    const first = await get<Page<Claim>>(`/conversations/${conversation.id}/claims?limit=2`);
    const second = await get<Page<Claim>>(
      `/conversations/${conversation.id}/claims?limit=2&cursor=${first.nextCursor ?? ''}`,
    );
    expect([...first.data, ...second.data].map((claim) => claim.id)).toEqual(ids);
    expect(first.data[0]).toMatchObject({
      messageId,
      quote: 'bookings',
      directness: 'STATED',
      verification: 'UNVERIFIED',
      verifiedAt: null,
    });
  });

  it('records who decided, when, and each change of mind', async () => {
    const {
      conversation,
      ids: [claimId = ''],
    } = await withClaims();

    const confirmed = await decide(claimId, 'confirm').expect(200);
    expect(confirmed.body).toMatchObject({
      verification: 'HUMAN_CONFIRMED',
      verifiedAt: new Date(harness.clock.now()).toISOString(),
    });
    // The same decision again changes nothing.
    await decide(claimId, 'confirm').expect(200);
    await decide(claimId, 'reject').expect(200);

    const listed = await get<Page<Claim>>(`/conversations/${conversation.id}/claims`);
    expect(listed.data).toMatchObject([{ verification: 'HUMAN_REJECTED' }]);
    expect(await rows('select verified_by from evidence_claims where tenant_id = $1')).toEqual([
      { verified_by: owner.userId },
    ]);
    expect(await reviews()).toEqual([
      expect.objectContaining({
        actor_kind: 'user',
        actor_id: owner.userId,
        metadata: expect.objectContaining({ from: 'UNVERIFIED', to: 'HUMAN_CONFIRMED' }) as object,
      }),
      expect.objectContaining({
        metadata: expect.objectContaining({
          from: 'HUMAN_CONFIRMED',
          to: 'HUMAN_REJECTED',
        }) as object,
      }),
    ]);
  });

  it('records one decision when the same one arrives at once', async () => {
    const {
      ids: [claimId = ''],
    } = await withClaims();
    await Promise.all([1, 2, 3].map(() => decide(claimId, 'confirm').expect(200)));
    expect(await reviews()).toHaveLength(1);
  });

  it('lets an operator decide, and a viewer only read', async () => {
    const {
      conversation,
      ids: [claimId = ''],
    } = await withClaims();
    const viewer = await harness.addMember(owner.tenantId, 'VIEWER');
    await api(viewer).get(`/api/v1/conversations/${conversation.id}/claims`).expect(200);
    await decide(claimId, 'confirm', viewer).expect(403);
    const operator = await harness.addMember(owner.tenantId, 'OPERATOR');
    await decide(claimId, 'confirm', operator).expect(200);
    await harness.http().post(`/api/v1/evidence-claims/${claimId}/confirm`).expect(401);
  });

  it('hides claims from another tenant, which can decide nothing', async () => {
    const {
      conversation,
      ids: [claimId = ''],
    } = await withClaims();
    const theirs = await harness.newOwner();
    const them = harness.as(theirs, theirs.tenantId);
    await them.get(`/api/v1/conversations/${conversation.id}/claims`).expect(404);
    await them.post(`/api/v1/evidence-claims/${claimId}/confirm`).expect(404);
    await decide(uuidv7(), 'confirm').expect(404);
    expect(await reviews()).toEqual([]);
  });

  it('names the contact and company with each conversation', async () => {
    const { conversation } = await aConversation();
    const names = { contactName: 'Sam Lee', companyName: 'Bright Smiles' };
    await expect(get(`/conversations/${conversation.id}`)).resolves.toMatchObject(names);
    await expect(get('/conversations')).resolves.toMatchObject({ data: [names] });
  });
});

describe('who may use the pipeline', () => {
  const writes = (prospect: Prospect, conversationId: string): [string, object][] => [
    ['/campaigns', { name: 'x' }],
    ['/prospects', prospectBody()],
    ['/conversations', thread(prospect)],
    [`/conversations/${conversationId}/messages`, message()],
    ['/suppressions', { kind: 'DOMAIN', value: 'x.example' }],
  ];

  it('lets a viewer read and change nothing', async () => {
    const { prospect, conversation } = await aConversation();
    const viewer = await harness.addMember(owner.tenantId, 'VIEWER');
    await api(viewer).get(`/api/v1/conversations/${conversation.id}`).expect(200);
    for (const [path, body] of writes(prospect, conversation.id)) {
      await api(viewer).post(`/api/v1${path}`).set('Idempotency-Key', key()).send(body).expect(403);
    }
  });

  it('refuses anonymous requests', async () => {
    for (const path of ['campaigns', 'prospects', 'conversations', 'suppressions']) {
      await harness.http().get(`/api/v1/${path}`).expect(401);
    }
  });

  it('shows another tenant nothing, and lets it change nothing', async () => {
    const campaign = await createCampaign();
    const { prospect, conversation } = await aConversation();
    await send(conversation.id, message());
    const theirs = await harness.newOwner();
    const them = api(theirs, theirs.tenantId);

    for (const path of [
      `campaigns/${campaign.id}`,
      `prospects/${prospect.id}`,
      `conversations/${conversation.id}`,
      `conversations/${conversation.id}/messages`,
    ]) {
      await them.get(`/api/v1/${path}`).expect(404);
    }
    for (const path of ['campaigns', 'prospects', 'conversations', 'suppressions']) {
      const response = await them.get(`/api/v1/${path}`).expect(200);
      expect(response.body, path).toEqual({ data: [], nextCursor: null });
    }
    const attempts: [string, object][] = [
      ['/conversations', thread(prospect, { externalId: 'theirs' })],
      [`/conversations/${conversation.id}/messages`, message({ externalId: 'theirs' })],
      ['/suppressions', { kind: 'CONTACT', value: prospect.contactId }],
      ['/prospects', prospectBody({ campaignId: campaign.id })],
    ];
    for (const [path, body] of attempts) {
      await them.post(`/api/v1${path}`).set('Idempotency-Key', key()).send(body).expect(404);
    }
    // The same address and thread are separate records for them.
    await them
      .post('/api/v1/prospects')
      .set('Idempotency-Key', key())
      .send(prospectBody())
      .expect(201);
    expect(await count('contacts')).toBe(1);
  });
});

describe('limits on importing', () => {
  it('can be switched off, while suppression stays available', async () => {
    const closed = await startHarness({}, { pipelineImportEnabled: false });
    try {
      const user = await closed.newOwner();
      const them = closed.as(user, user.tenantId);
      const response = await them
        .post('/api/v1/prospects')
        .set('Idempotency-Key', key())
        .send(prospectBody())
        .expect(403);
      expect(response.body).toMatchObject({
        detail: 'Importing is switched off in this environment',
      });
      await them
        .post('/api/v1/conversations')
        .send(thread({ id: uuidv7(), contactId: uuidv7() } as Prospect))
        .expect(403);
      await them.post(`/api/v1/conversations/${uuidv7()}/messages`).send(message()).expect(403);
      await them
        .post('/api/v1/suppressions')
        .send({ kind: 'DOMAIN', value: 'x.example' })
        .expect(201);
    } finally {
      await closed.close();
    }
  });

  it('limits how often a tenant imports', async () => {
    const limited = await startHarness({
      limits: {
        ...DEFAULT_LIMITS,
        loginPerIp: { max: 100, windowSeconds: 60 },
        importsPerTenant: { perMinute: 1, perDay: 10 },
      },
    });
    try {
      const user = await limited.newOwner();
      const attempt = () =>
        limited
          .as(user, user.tenantId)
          .post('/api/v1/prospects')
          .set('Idempotency-Key', key())
          .send(prospectBody());
      await attempt().expect(201);
      const refused = await attempt().expect(429);
      expect(refused.body).toMatchObject({ code: 'RATE_LIMITED' });
    } finally {
      await limited.close();
    }
  });
});
